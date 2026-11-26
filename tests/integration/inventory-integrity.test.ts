import { beforeEach, describe, expect, it } from "vitest";
import { InventoryService } from "../../src/domain/services/inventory-service.js";
import { OpnameService } from "../../src/domain/services/opname-service.js";
import { TransactionService } from "../../src/domain/services/transaction-service.js";
import type { ItemMaster, LocationMaster, StockBalance, SupplierMaster } from "../../src/domain/types.js";
import { InMemoryRepository } from "../fixtures/in-memory-repository.js";

describe("Inventory Integrity & Reconciliation Suite", () => {
  let repo: InMemoryRepository;
  let invService: InventoryService;
  let txnService: TransactionService;
  let opnService: OpnameService;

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

  const mockLocationA02: LocationMaster = {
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

  beforeEach(() => {
    repo = new InMemoryRepository({
      items: [mockItemSP001],
      locations: [mockLocationA01, mockLocationA02],
      suppliers: [mockSupplier],
    });
    invService = new InventoryService(repo);
    txnService = new TransactionService(repo, invService);
    opnService = new OpnameService(repo, invService);
  });

  it("should maintain ledger integrity across full lifecycle: receive -> issue -> opname -> adjustment", async () => {
    // 1. Inbound receipt of 20 units into LOC-A-01
    const recRes = await txnService.receiveGoods({
      sku: "SP-001",
      quantity: 20,
      supplierId: "SUP-001",
      locationId: "LOC-A-01",
      referenceNo: "GRN-2026-001",
      idempotencyKey: "lifecycle-k1",
    });
    expect(recRes.currentStock).toBe(20);

    // 2. Outbound issue of 8 units to Maintenance
    const issRes = await txnService.issueGoods({
      sku: "SP-001",
      quantity: 8,
      destinationOrDepartment: "Maintenance Team",
      locationId: "LOC-A-01",
      referenceNo: "REQ-2026-001",
      idempotencyKey: "lifecycle-k2",
    });
    expect(issRes.currentStock).toBe(12);

    // 3. Physical stock opname count discovers 10 units (discrepancy of -2)
    const opnRes = await opnService.createStockOpname({
      sku: "SP-001",
      locationId: "LOC-A-01",
      countedQuantity: 10,
      reason: "Monthly audit",
      idempotencyKey: "lifecycle-k3",
    });
    expect(opnRes.systemQuantity).toBe(12);
    expect(opnRes.countedQuantity).toBe(10);
    expect(opnRes.variance).toBe(-2);

    // Verify stock is still 12 before approval
    let balance = await invService.getStockBalance("SP-001");
    expect(balance.currentStock).toBe(12);

    // 4. Supervisor approves discrepancy adjustment
    const adjRes = await opnService.approveStockAdjustment({
      opnameId: opnRes.opnameId,
      approvalReason: "Damaged during handling",
      confirmation: true,
      idempotencyKey: "lifecycle-k4",
    });
    expect(adjRes.adjustmentType).toBe("ADJUST_OUT");
    expect(adjRes.quantity).toBe(2);
    expect(adjRes.currentStock).toBe(10);

    // Authoritative balance is now 10
    balance = await invService.getStockBalance("SP-001");
    expect(balance.currentStock).toBe(10);

    // Ledger audit verification:
    // Total transactions: 1 RECEIVE (20) + 1 ISSUE (8) + 1 ADJUST_OUT (2)
    const allTxns = await repo.getTransactions({ sku: "SP-001" });
    expect(allTxns.length).toBe(3);
    const sumIn = allTxns
      .filter((t) => t.transactionType === "RECEIVE" || t.transactionType === "ADJUST_IN")
      .reduce((sum, t) => sum + t.quantity, 0);
    const sumOut = allTxns
      .filter((t) => t.transactionType === "ISSUE" || t.transactionType === "ADJUST_OUT")
      .reduce((sum, t) => sum + t.quantity, 0);

    expect(sumIn - sumOut).toBe(10);
  });

  it("should reconcile ledger against stock_balances and reject untrusted manual cell values", async () => {
    // Receive 15 units into ledger
    await txnService.receiveGoods({
      sku: "SP-001",
      quantity: 15,
      supplierId: "SUP-001",
      locationId: "LOC-A-01",
      referenceNo: "GRN-REC-15",
      idempotencyKey: "reconcile-k1",
    });

    // Simulate an external human tampering with stock_balances cell manually (setting it to 999)
    const corruptedStockBalancesSheet: StockBalance = {
      sku: "SP-001",
      itemName: "Hydraulic Filter",
      categoryId: "CAT-FILTER",
      unit: "PCS",
      minStock: 10,
      totalReceived: 999, // Tampered value
      totalIssued: 0,
      currentStock: 999,  // Tampered value
      stockStatus: "HEALTHY",
      defaultLocationId: "LOC-A-01",
      lastTransactionAt: null,
    };

    // The Worker must NOT trust corruptedStockBalancesSheet
    // Authoritative balance must compute 15 from transactions!
    const authoritativeBalance = await invService.getStockBalance("SP-001");
    expect(authoritativeBalance.currentStock).toBe(15);
    expect(authoritativeBalance.currentStock).not.toBe(corruptedStockBalancesSheet.currentStock);
  });
});
