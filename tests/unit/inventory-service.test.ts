import { beforeEach, describe, expect, it } from "vitest";
import { InventoryService } from "../../src/domain/services/inventory-service.js";
import type { ItemMaster } from "../../src/domain/types.js";
import { InMemoryRepository } from "../fixtures/in-memory-repository.js";

describe("InventoryService (Authoritative Ledger Balances)", () => {
  let repo: InMemoryRepository;
  let service: InventoryService;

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

  const mockItemSP002: ItemMaster = {
    sku: "SP-002",
    itemName: "Engine Oil",
    categoryId: "CAT-LUBRICANT",
    description: "Diesel oil",
    unit: "L",
    minStock: 20,
    reorderQty: 40,
    unitCost: 72000,
    preferredSupplierId: "SUP-002",
    defaultLocationId: "LOC-B-01",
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

  beforeEach(() => {
    repo = new InMemoryRepository({
      items: [mockItemSP001, mockItemSP002, mockItemSP003],
    });
    service = new InventoryService(repo);
  });

  it("should calculate balance from transactions: RECEIVE + ADJUST_IN - ISSUE - ADJUST_OUT", async () => {
    // 1. Initial RECEIVE of 12 units
    await repo.appendTransaction({
      transactionDate: "2026-11-01T09:00:00Z",
      transactionType: "RECEIVE",
      sku: "SP-001",
      quantity: 12,
      unitCost: 185000,
      supplierId: "SUP-001",
      referenceNo: "INIT-01",
      destinationOrDepartment: null,
      locationId: "LOC-A-01",
      performedBy: "system",
      notes: null,
      idempotencyKey: "k1",
    });

    // 2. ISSUE of 2 units
    await repo.appendTransaction({
      transactionDate: "2026-11-02T10:00:00Z",
      transactionType: "ISSUE",
      sku: "SP-001",
      quantity: 2,
      unitCost: 185000,
      supplierId: null,
      referenceNo: "ISSUE-01",
      destinationOrDepartment: "Workshop",
      locationId: "LOC-A-01",
      performedBy: "operator",
      notes: null,
      idempotencyKey: "k2",
    });

    // 3. ADJUST_IN of 3 units
    await repo.appendTransaction({
      transactionDate: "2026-11-03T11:00:00Z",
      transactionType: "ADJUST_IN",
      sku: "SP-001",
      quantity: 3,
      unitCost: 185000,
      supplierId: null,
      referenceNo: "ADJ-01",
      destinationOrDepartment: null,
      locationId: "LOC-A-01",
      performedBy: "supervisor",
      notes: null,
      idempotencyKey: "k3",
    });

    // 4. ADJUST_OUT of 1 unit
    await repo.appendTransaction({
      transactionDate: "2026-11-04T12:00:00Z",
      transactionType: "ADJUST_OUT",
      sku: "SP-001",
      quantity: 1,
      unitCost: 185000,
      supplierId: null,
      referenceNo: "ADJ-02",
      destinationOrDepartment: null,
      locationId: "LOC-A-01",
      performedBy: "supervisor",
      notes: null,
      idempotencyKey: "k4",
    });

    // Expected: 12 + 3 (received/adj_in) - 2 - 1 (issued/adj_out) = 12
    const balance = await service.getStockBalance("SP-001");
    expect(balance.currentStock).toBe(12);
    expect(balance.totalReceived).toBe(15);
    expect(balance.totalIssued).toBe(3);
    expect(balance.stockStatus).toBe("HEALTHY"); // minStock is 10, 12 >= 10
  });

  it("should calculate stock across multiple bin locations", async () => {
    // Receive 10 at LOC-A-01
    await repo.appendTransaction({
      transactionDate: "2026-11-01T09:00:00Z",
      transactionType: "RECEIVE",
      sku: "SP-001",
      quantity: 10,
      unitCost: 185000,
      supplierId: "SUP-001",
      referenceNo: "REC-1",
      destinationOrDepartment: null,
      locationId: "LOC-A-01",
      performedBy: "operator",
      notes: null,
      idempotencyKey: "k-loc-1",
    });

    // Receive 5 at LOC-A-02
    await repo.appendTransaction({
      transactionDate: "2026-11-01T09:30:00Z",
      transactionType: "RECEIVE",
      sku: "SP-001",
      quantity: 5,
      unitCost: 185000,
      supplierId: "SUP-001",
      referenceNo: "REC-2",
      destinationOrDepartment: null,
      locationId: "LOC-A-02",
      performedBy: "operator",
      notes: null,
      idempotencyKey: "k-loc-2",
    });

    // Issue 2 from LOC-A-01
    await repo.appendTransaction({
      transactionDate: "2026-11-02T10:00:00Z",
      transactionType: "ISSUE",
      sku: "SP-001",
      quantity: 2,
      unitCost: 185000,
      supplierId: null,
      referenceNo: "ISS-1",
      destinationOrDepartment: "Team A",
      locationId: "LOC-A-01",
      performedBy: "operator",
      notes: null,
      idempotencyKey: "k-loc-3",
    });

    const balance = await service.getStockBalance("SP-001");
    expect(balance.currentStock).toBe(13); // 15 - 2 = 13 total

    expect(balance.locations.length).toBe(2);
    const locA01 = balance.locations.find((l) => l.locationId === "LOC-A-01");
    const locA02 = balance.locations.find((l) => l.locationId === "LOC-A-02");

    expect(locA01?.currentStock).toBe(8); // 10 - 2
    expect(locA02?.currentStock).toBe(5); // 5 - 0
  });

  it("should accurately detect low-stock and out-of-stock items", async () => {
    // SP-003 has minStock = 5. Seed with 4 units -> LOW STOCK
    await repo.appendTransaction({
      transactionDate: "2026-11-01T09:00:00Z",
      transactionType: "RECEIVE",
      sku: "SP-003",
      quantity: 4,
      unitCost: 45000,
      supplierId: "SUP-003",
      referenceNo: "REC-3",
      destinationOrDepartment: null,
      locationId: "LOC-A-02",
      performedBy: "operator",
      notes: null,
      idempotencyKey: "k-low-1",
    });

    const balanceSP003 = await service.getStockBalance("SP-003");
    expect(balanceSP003.stockStatus).toBe("LOW STOCK");

    // SP-002 has 0 transactions -> OUT OF STOCK
    const balanceSP002 = await service.getStockBalance("SP-002");
    expect(balanceSP002.currentStock).toBe(0);
    expect(balanceSP002.stockStatus).toBe("OUT OF STOCK");

    const lowStockList = await service.getLowStockItems();
    // Both SP-002 (0 < 20) and SP-003 (4 < 5) should be present
    const skus = lowStockList.map((i) => i.sku);
    expect(skus).toContain("SP-002");
    expect(skus).toContain("SP-003");
  });

  it("should compute overall warehouse operational summary", async () => {
    // Add 10 units for SP-001
    await repo.appendTransaction({
      transactionDate: "2026-11-01T09:00:00Z",
      transactionType: "RECEIVE",
      sku: "SP-001",
      quantity: 10,
      unitCost: 185000,
      supplierId: "SUP-001",
      referenceNo: "REC-1",
      destinationOrDepartment: null,
      locationId: "LOC-A-01",
      performedBy: "operator",
      notes: null,
      idempotencyKey: "k-sum-1",
    });

    const summary = await service.getWarehouseSummary();
    expect(summary.warehouseCode).toBe("WH-MAIN");
    expect(summary.totalActiveSkus).toBe(3);
    expect(summary.totalUnitsOnHand).toBe(10);
    expect(summary.lowStockCount).toBe(0);
    expect(summary.outOfStockCount).toBe(2); // SP-002 and SP-003 are 0
    expect(summary.recentMovementsCount).toBe(1);
  });
});
