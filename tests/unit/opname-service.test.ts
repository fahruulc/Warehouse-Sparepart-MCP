import { beforeEach, describe, expect, it } from "vitest";
import { InventoryService } from "../../src/domain/services/inventory-service.js";
import { OpnameService } from "../../src/domain/services/opname-service.js";
import { TransactionService } from "../../src/domain/services/transaction-service.js";
import type { ItemMaster, LocationMaster, SupplierMaster } from "../../src/domain/types.js";
import { InMemoryRepository } from "../fixtures/in-memory-repository.js";

describe("OpnameService (Physical Count & Stale Discrepancy Reconciliation)", () => {
  let repo: InMemoryRepository;
  let inventoryService: InventoryService;
  let txnService: TransactionService;
  let opnameService: OpnameService;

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

  const mockLocationA01: LocationMaster = {
    locationId: "LOC-A-01",
    warehouseCode: "WH-MAIN",
    zone: "A",
    rack: "R01",
    bin: "B01",
    description: "Rack 1 Bin 1",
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
      items: [mockItemSP001],
      locations: [mockLocationA01],
      suppliers: [mockSupplier],
    });
    inventoryService = new InventoryService(repo);
    txnService = new TransactionService(repo, inventoryService);
    opnameService = new OpnameService(repo, inventoryService);

    // Initial stock: 10 units at LOC-A-01
    await txnService.receiveGoods({
      sku: "SP-001",
      quantity: 10,
      supplierId: "SUP-001",
      locationId: "LOC-A-01",
      referenceNo: "INIT-01",
      idempotencyKey: "k-init-opname",
    });
  });

  it("should record physical count without modifying current inventory balance", async () => {
    // Physical count found 8 units (system has 10, variance = -2)
    const opname = await opnameService.createStockOpname({
      sku: "SP-001",
      locationId: "LOC-A-01",
      countedQuantity: 8,
      reason: "Quarterly stocktaking",
      countedBy: "warehouse-operator",
      idempotencyKey: "k-opn-1",
    });

    expect(opname.opnameId).toMatch(/^OPN-\d{8}-[A-F0-9]{4}$/);
    expect(opname.systemQuantity).toBe(10);
    expect(opname.countedQuantity).toBe(8);
    expect(opname.variance).toBe(-2);
    expect(opname.status).toBe("COUNTED");

    // CRITICAL: Stock balance must NOT have changed yet!
    const balance = await inventoryService.getStockBalance("SP-001");
    expect(balance.currentStock).toBe(10);
  });

  it("should approve shortage adjustment (variance < 0) and create ADJUST_OUT transaction", async () => {
    const opname = await opnameService.createStockOpname({
      sku: "SP-001",
      locationId: "LOC-A-01",
      countedQuantity: 8,
      reason: "Missing filters",
      idempotencyKey: "k-opn-shortage",
    });

    const adj = await opnameService.approveStockAdjustment({
      opnameId: opname.opnameId,
      approvalReason: "Confirmed shortage after recount",
      confirmation: true,
      idempotencyKey: "k-adj-shortage",
    });

    expect(adj.adjustmentType).toBe("ADJUST_OUT");
    expect(adj.quantity).toBe(2);
    expect(adj.previousStock).toBe(10);
    expect(adj.currentStock).toBe(8);

    // Now balance must be 8
    const balance = await inventoryService.getStockBalance("SP-001");
    expect(balance.currentStock).toBe(8);
  });

  it("should approve surplus adjustment (variance > 0) and create ADJUST_IN transaction", async () => {
    const opname = await opnameService.createStockOpname({
      sku: "SP-001",
      locationId: "LOC-A-01",
      countedQuantity: 14, // Surplus of +4
      reason: "Found extra box",
      idempotencyKey: "k-opn-surplus",
    });

    const adj = await opnameService.approveStockAdjustment({
      opnameId: opname.opnameId,
      approvalReason: "Confirmed unrecorded return",
      confirmation: true,
      idempotencyKey: "k-adj-surplus",
    });

    expect(adj.adjustmentType).toBe("ADJUST_IN");
    expect(adj.quantity).toBe(4);
    expect(adj.previousStock).toBe(10);
    expect(adj.currentStock).toBe(14);

    const balance = await inventoryService.getStockBalance("SP-001");
    expect(balance.currentStock).toBe(14);
  });

  it("should handle zero-variance opname without creating ledger transactions", async () => {
    const opname = await opnameService.createStockOpname({
      sku: "SP-001",
      locationId: "LOC-A-01",
      countedQuantity: 10, // Exact match
      reason: "Annual audit",
      idempotencyKey: "k-opn-zero",
    });

    const initialTxnCount = repo.transactions.length;

    const adj = await opnameService.approveStockAdjustment({
      opnameId: opname.opnameId,
      approvalReason: "Verified exact match",
      confirmation: true,
      idempotencyKey: "k-adj-zero",
    });

    expect(adj.adjustmentType).toBe("NONE");
    expect(adj.quantity).toBe(0);
    expect(adj.currentStock).toBe(10);
    // No new transaction row appended!
    expect(repo.transactions.length).toBe(initialTxnCount);
  });

  it("should detect stale stock counts and reject approval if movements occurred since count (BR-10)", async () => {
    // 1. Record physical count when stock is 10
    const opname = await opnameService.createStockOpname({
      sku: "SP-001",
      locationId: "LOC-A-01",
      countedQuantity: 8,
      reason: "Audit count",
      idempotencyKey: "k-opn-stale",
    });

    // Ensure subsequent transaction timestamp is strictly later than opname
    await new Promise((r) => setTimeout(r, 15));

    // 2. An operational stock movement occurs AFTER the physical count
    await txnService.issueGoods({
      sku: "SP-001",
      quantity: 1,
      destinationOrDepartment: "Emergency repair",
      locationId: "LOC-A-01",
      referenceNo: "REQ-EMERG",
      idempotencyKey: "k-subsequent-issue",
    });

    // 3. Supervisor attempts to approve the earlier opname
    await expect(
      opnameService.approveStockAdjustment({
        opnameId: opname.opnameId,
        approvalReason: "Attempting stale approval",
        confirmation: true,
        idempotencyKey: "k-adj-attempt",
      })
    ).rejects.toThrow(/Stock for 'SP-001' at 'LOC-A-01' has changed since the count on .* Recount required\./);
  });

  it("should reject approval when confirmation is false", async () => {
    const opname = await opnameService.createStockOpname({
      sku: "SP-001",
      locationId: "LOC-A-01",
      countedQuantity: 8,
      reason: "Audit count",
      idempotencyKey: "k-opn-conf",
    });

    await expect(
      opnameService.approveStockAdjustment({
        opnameId: opname.opnameId,
        approvalReason: "Missing confirmation",
        confirmation: false,
        idempotencyKey: "k-adj-conf-fail",
      })
    ).rejects.toThrow("Approval requires explicit confirmation (confirmation: true).");
  });
});
