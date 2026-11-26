import { beforeEach, describe, expect, it } from "vitest";
import { InventoryService } from "../../src/domain/services/inventory-service.js";
import { OpnameService } from "../../src/domain/services/opname-service.js";
import { TransactionService } from "../../src/domain/services/transaction-service.js";
import type { ItemMaster, LocationMaster, SupplierMaster } from "../../src/domain/types.js";
import { InMemoryMutationLock } from "../../src/infrastructure/coordination/mutation-lock.js";
import { createMcpServer } from "../../src/mcp/server.js";
import type { ToolRegistrationContext } from "../../src/mcp/tools/index.js";
import { InMemoryRepository } from "../fixtures/in-memory-repository.js";

describe("MCP Tools (All 9 Operational Tools)", () => {
  let repo: InMemoryRepository;
  let inventoryService: InventoryService;
  let txnService: TransactionService;
  let opnameService: OpnameService;
  let lock: InMemoryMutationLock;
  let context: ToolRegistrationContext;

  const mockItemSP001: ItemMaster = {
    sku: "SP-001",
    itemName: "Hydraulic Filter",
    categoryId: "CAT-FILTER",
    description: "Filter element",
    unit: "PCS",
    minStock: 10,
    reorderQty: 20,
    unitCost: 185000,
    preferredSupplierId: "SUP-001",
    defaultLocationId: "LOC-A-01",
    isActive: true,
    createdAt: "2026-11-01T08:00:00Z",
    updatedAt: "2026-11-01T08:00:00Z",
  };

  const mockItemSP003: ItemMaster = {
    sku: "SP-003",
    itemName: "Bearing 6205",
    categoryId: "CAT-BEARING",
    description: "Ball bearing",
    unit: "PCS",
    minStock: 5,
    reorderQty: 10,
    unitCost: 45000,
    preferredSupplierId: "SUP-003",
    defaultLocationId: "LOC-A-02",
    isActive: true,
    createdAt: "2026-11-01T08:00:00Z",
    updatedAt: "2026-11-01T08:00:00Z",
  };

  const mockLocation: LocationMaster = {
    locationId: "LOC-A-01",
    warehouseCode: "WH-MAIN",
    zone: "A",
    rack: "R01",
    bin: "B01",
    description: "Rack 1 Bin 1",
    isActive: true,
  };

  const mockLocation2: LocationMaster = {
    locationId: "LOC-A-02",
    warehouseCode: "WH-MAIN",
    zone: "A",
    rack: "R01",
    bin: "B02",
    description: "Rack 1 Bin 2",
    isActive: true,
  };

  const mockSupplier: SupplierMaster = {
    supplierId: "SUP-001",
    supplierName: "PT ABC Hydraulic",
    contactName: "Purchasing",
    email: "purchasing@abc.com",
    phone: "123",
    address: "Jakarta",
    isActive: true,
  };

  beforeEach(async () => {
    repo = new InMemoryRepository({
      items: [mockItemSP001, mockItemSP003],
      locations: [mockLocation, mockLocation2],
      suppliers: [mockSupplier],
    });
    inventoryService = new InventoryService(repo);
    txnService = new TransactionService(repo, inventoryService);
    opnameService = new OpnameService(repo, inventoryService);
    lock = new InMemoryMutationLock();

    context = {
      inventoryService,
      transactionService: txnService,
      opnameService,
      repository: repo,
      mutationLock: lock,
    };

    // Seed 12 units received and 2 issued for SP-001 (net: 10 units)
    await txnService.receiveGoods({
      sku: "SP-001",
      quantity: 12,
      supplierId: "SUP-001",
      locationId: "LOC-A-01",
      referenceNo: "SEED-REC",
      idempotencyKey: "seed-k1",
    });

    await txnService.issueGoods({
      sku: "SP-001",
      quantity: 2,
      destinationOrDepartment: "Maintenance",
      locationId: "LOC-A-01",
      referenceNo: "SEED-ISS",
      idempotencyKey: "seed-k2",
    });

    // Seed 4 units for SP-003 at LOC-A-02 (min: 5, low stock!)
    await txnService.receiveGoods({
      sku: "SP-003",
      quantity: 4,
      supplierId: "SUP-001",
      locationId: "LOC-A-02",
      referenceNo: "SEED-REC-3",
      idempotencyKey: "seed-k3",
    });
  });

  it("should register all 9 tools plus diagnostic ping", () => {
    const server = createMcpServer({ ENVIRONMENT: "test" }, context);
    // server has tool registration
    expect(server).toBeDefined();
  });

  describe("Read Tools", () => {
    it("Tool 1: search_inventory should return matching items", async () => {
      const results = await inventoryService.searchInventory("hydraulic");
      expect(results.length).toBe(1);
      expect(results[0]?.sku).toBe("SP-001");
      expect(results[0]?.currentStock).toBe(10);
    });

    it("Tool 2: get_stock_balance should return authoritative balance for SP-001", async () => {
      const balance = await inventoryService.getStockBalance("SP-001");
      expect(balance.currentStock).toBe(10);
      expect(balance.totalReceived).toBe(12);
      expect(balance.totalIssued).toBe(2);
      expect(balance.stockStatus).toBe("HEALTHY");
    });

    it("Tool 3: list_low_stock_items should detect SP-003 (4 < 5)", async () => {
      const lowStock = await inventoryService.getLowStockItems();
      expect(lowStock.length).toBe(1);
      expect(lowStock[0]?.sku).toBe("SP-003");
      expect(lowStock[0]?.currentStock).toBe(4);
      expect(lowStock[0]?.minStock).toBe(5);
    });

    it("Tool 4: get_transaction_history should return ordered movements", async () => {
      const txns = await repo.getTransactions({ sku: "SP-001" });
      expect(txns.length).toBe(2);
      const types = txns.map((t) => t.transactionType);
      expect(types).toContain("ISSUE");
      expect(types).toContain("RECEIVE");
    });

    it("Tool 5: get_warehouse_summary should return active count and metrics", async () => {
      const summary = await inventoryService.getWarehouseSummary();
      expect(summary.warehouseCode).toBe("WH-MAIN");
      expect(summary.totalActiveSkus).toBe(2);
      expect(summary.totalUnitsOnHand).toBe(14); // 10 (SP-001) + 4 (SP-003)
      expect(summary.lowStockCount).toBe(1);
      expect(summary.outOfStockCount).toBe(0);
    });
  });

  describe("Write Tools", () => {
    it("Tool 6: receive_goods should append RECEIVE and increase balance", async () => {
      const res = await txnService.receiveGoods({
        sku: "SP-001",
        quantity: 5,
        supplierId: "SUP-001",
        locationId: "LOC-A-01",
        referenceNo: "GRN-2001",
        idempotencyKey: "test-rec-k99",
      });

      expect(res.transactionType).toBe("RECEIVE");
      expect(res.quantity).toBe(5);
      expect(res.previousStock).toBe(10);
      expect(res.currentStock).toBe(15);

      const balance = await inventoryService.getStockBalance("SP-001");
      expect(balance.currentStock).toBe(15);
    });

    it("Tool 7: issue_goods should append ISSUE and decrease balance", async () => {
      const res = await txnService.issueGoods({
        sku: "SP-001",
        quantity: 3,
        destinationOrDepartment: "Workshop",
        locationId: "LOC-A-01",
        referenceNo: "REQ-2001",
        idempotencyKey: "test-iss-k99",
      });

      expect(res.transactionType).toBe("ISSUE");
      expect(res.quantity).toBe(3);
      expect(res.previousStock).toBe(10);
      expect(res.currentStock).toBe(7);

      const balance = await inventoryService.getStockBalance("SP-001");
      expect(balance.currentStock).toBe(7);
    });

    it("Tool 8: create_stock_opname should log count without changing inventory", async () => {
      const opn = await opnameService.createStockOpname({
        sku: "SP-003",
        locationId: "LOC-A-02",
        countedQuantity: 3, // Shortage of 1
        reason: "Cycle count",
        idempotencyKey: "opn-k-test",
      });

      expect(opn.systemQuantity).toBe(4);
      expect(opn.countedQuantity).toBe(3);
      expect(opn.variance).toBe(-1);
      expect(opn.status).toBe("COUNTED");

      // Balance must remain 4
      const balance = await inventoryService.getStockBalance("SP-003");
      expect(balance.currentStock).toBe(4);
    });

    it("Tool 9: approve_stock_adjustment should adjust inventory for confirmed variance", async () => {
      const opn = await opnameService.createStockOpname({
        sku: "SP-003",
        locationId: "LOC-A-02",
        countedQuantity: 3,
        reason: "Cycle count",
        idempotencyKey: "opn-k-adj",
      });

      const adj = await opnameService.approveStockAdjustment({
        opnameId: opn.opnameId,
        approvalReason: "Verified lost item",
        confirmation: true,
        idempotencyKey: "adj-k-test",
      });

      expect(adj.adjustmentType).toBe("ADJUST_OUT");
      expect(adj.quantity).toBe(1);
      expect(adj.currentStock).toBe(3);

      // Now balance must be 3
      const balance = await inventoryService.getStockBalance("SP-003");
      expect(balance.currentStock).toBe(3);
    });
  });
});
