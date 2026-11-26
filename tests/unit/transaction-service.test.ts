import { beforeEach, describe, expect, it } from "vitest";
import { InventoryService } from "../../src/domain/services/inventory-service.js";
import { TransactionService } from "../../src/domain/services/transaction-service.js";
import type { ItemMaster, LocationMaster, SupplierMaster } from "../../src/domain/types.js";
import { InMemoryRepository } from "../fixtures/in-memory-repository.js";

describe("TransactionService (Receive, Issue & Idempotency Rules)", () => {
  let repo: InMemoryRepository;
  let inventoryService: InventoryService;
  let txnService: TransactionService;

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
    itemName: "Engine Oil 15W-40",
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

  const mockItemInactive: ItemMaster = {
    sku: "SP-DISCONTINUED",
    itemName: "Old Sensor",
    categoryId: "CAT-ELECTRICAL",
    description: "Deprecated sensor",
    unit: "PCS",
    minStock: 0,
    reorderQty: 0,
    unitCost: 100000,
    preferredSupplierId: null,
    defaultLocationId: "LOC-A-01",
    isActive: false,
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
      items: [mockItemSP001, mockItemSP002, mockItemInactive],
      locations: [mockLocationA01, mockLocationA02],
      suppliers: [mockSupplier],
    });
    inventoryService = new InventoryService(repo);
    txnService = new TransactionService(repo, inventoryService);
  });

  describe("receiveGoods", () => {
    it("should successfully receive stock and update balance", async () => {
      const res = await txnService.receiveGoods({
        sku: "SP-001",
        quantity: 15,
        supplierId: "SUP-001",
        locationId: "LOC-A-01",
        referenceNo: "GRN-1001",
        notes: "First delivery",
        idempotencyKey: "key-rec-1",
      });

      expect(res.transactionId).toMatch(/^TXN-\d{8}-[A-F0-9]{4}$/);
      expect(res.sku).toBe("SP-001");
      expect(res.transactionType).toBe("RECEIVE");
      expect(res.quantity).toBe(15);
      expect(res.previousStock).toBe(0);
      expect(res.currentStock).toBe(15);

      // Verify authoritative balance in service
      const balance = await inventoryService.getStockBalance("SP-001");
      expect(balance.currentStock).toBe(15);
    });

    it("should reject receiving an unknown SKU", async () => {
      await expect(
        txnService.receiveGoods({
          sku: "NON-EXISTENT",
          quantity: 10,
          supplierId: "SUP-001",
          locationId: "LOC-A-01",
          referenceNo: "GRN-1002",
          idempotencyKey: "k-fail-sku",
        })
      ).rejects.toThrow("Item with SKU 'NON-EXISTENT' does not exist.");
    });

    it("should reject receiving an inactive SKU (BR-02)", async () => {
      await expect(
        txnService.receiveGoods({
          sku: "SP-DISCONTINUED",
          quantity: 5,
          supplierId: "SUP-001",
          locationId: "LOC-A-01",
          referenceNo: "GRN-1003",
          idempotencyKey: "k-fail-inactive",
        })
      ).rejects.toThrow("Item with SKU 'SP-DISCONTINUED' is inactive and cannot be transacted.");
    });

    it("should reject receiving with invalid location or supplier reference", async () => {
      await expect(
        txnService.receiveGoods({
          sku: "SP-001",
          quantity: 5,
          supplierId: "SUP-UNKNOWN",
          locationId: "LOC-A-01",
          referenceNo: "GRN-1004",
          idempotencyKey: "k-fail-sup",
        })
      ).rejects.toThrow("Supplier 'SUP-UNKNOWN' does not exist.");

      await expect(
        txnService.receiveGoods({
          sku: "SP-001",
          quantity: 5,
          supplierId: "SUP-001",
          locationId: "LOC-UNKNOWN",
          referenceNo: "GRN-1005",
          idempotencyKey: "k-fail-loc",
        })
      ).rejects.toThrow("Location 'LOC-UNKNOWN' does not exist.");
    });

    it("should enforce integer quantities for discrete units and allow decimals for fluid units", async () => {
      // Discrete unit PCS cannot have decimal
      await expect(
        txnService.receiveGoods({
          sku: "SP-001",
          quantity: 2.5,
          supplierId: "SUP-001",
          locationId: "LOC-A-01",
          referenceNo: "GRN-1006",
          idempotencyKey: "k-fail-dec",
        })
      ).rejects.toThrow("Quantity for discrete unit 'PCS' must be a whole integer");

      // Continuous unit L allows decimals
      const oilRes = await txnService.receiveGoods({
        sku: "SP-002",
        quantity: 25.75,
        supplierId: "SUP-001",
        locationId: "LOC-A-01",
        referenceNo: "GRN-1007",
        idempotencyKey: "k-oil-dec",
      });
      expect(oilRes.quantity).toBe(25.75);
      expect(oilRes.currentStock).toBe(25.75);
    });

    it("should reject negative or zero quantities", async () => {
      await expect(
        txnService.receiveGoods({
          sku: "SP-001",
          quantity: 0,
          supplierId: "SUP-001",
          locationId: "LOC-A-01",
          referenceNo: "GRN-1008",
          idempotencyKey: "k-zero",
        })
      ).rejects.toThrow("Transaction quantity must be strictly greater than zero");

      await expect(
        txnService.receiveGoods({
          sku: "SP-001",
          quantity: -5,
          supplierId: "SUP-001",
          locationId: "LOC-A-01",
          referenceNo: "GRN-1009",
          idempotencyKey: "k-neg",
        })
      ).rejects.toThrow("Transaction quantity must be strictly greater than zero");
    });
  });

  describe("issueGoods & Negative Stock Prevention", () => {
    beforeEach(async () => {
      // Seed 10 units of SP-001 into LOC-A-01
      await txnService.receiveGoods({
        sku: "SP-001",
        quantity: 10,
        supplierId: "SUP-001",
        locationId: "LOC-A-01",
        referenceNo: "INIT-01",
        idempotencyKey: "init-key-1",
      });
    });

    it("should issue goods when sufficient stock exists", async () => {
      const res = await txnService.issueGoods({
        sku: "SP-001",
        quantity: 4,
        destinationOrDepartment: "Maintenance Workshop",
        locationId: "LOC-A-01",
        referenceNo: "REQ-01",
        idempotencyKey: "iss-key-1",
      });

      expect(res.transactionType).toBe("ISSUE");
      expect(res.quantity).toBe(4);
      expect(res.previousStock).toBe(10);
      expect(res.currentStock).toBe(6);

      const balance = await inventoryService.getStockBalance("SP-001");
      expect(balance.currentStock).toBe(6);
    });

    it("should reject issuance when quantity exceeds available stock (preventing negative stock)", async () => {
      // Available is 10. Attempt to issue 11.
      await expect(
        txnService.issueGoods({
          sku: "SP-001",
          quantity: 11,
          destinationOrDepartment: "Maintenance Team",
          locationId: "LOC-A-01",
          referenceNo: "REQ-02",
          idempotencyKey: "iss-key-over",
        })
      ).rejects.toThrow(/Insufficient stock for SKU 'SP-001' at location 'LOC-A-01'\. Available: 10 PCS, requested: 11 PCS\./);

      // Verify no transaction was recorded and balance remains 10
      const balance = await inventoryService.getStockBalance("SP-001");
      expect(balance.currentStock).toBe(10);
    });

    it("should enforce location-specific stock availability", async () => {
      // 10 units are in LOC-A-01, but LOC-A-02 has 0 units.
      // Attempting to issue from LOC-A-02 must be rejected!
      await expect(
        txnService.issueGoods({
          sku: "SP-001",
          quantity: 2,
          destinationOrDepartment: "Team B",
          locationId: "LOC-A-02",
          referenceNo: "REQ-03",
          idempotencyKey: "iss-key-loc2",
        })
      ).rejects.toThrow(/Insufficient stock for SKU 'SP-001' at location 'LOC-A-02'\. Available: 0 PCS, requested: 2 PCS\./);
    });
  });

  describe("Idempotency Validation (BR-07)", () => {
    it("should return identical cached result when repeating identical receive request", async () => {
      const res1 = await txnService.receiveGoods({
        sku: "SP-001",
        quantity: 8,
        supplierId: "SUP-001",
        locationId: "LOC-A-01",
        referenceNo: "GRN-555",
        idempotencyKey: "idemp-key-dup",
      });

      expect(repo.transactions.length).toBe(1);

      // Repeat request with exact same payload and key
      const res2 = await txnService.receiveGoods({
        sku: "SP-001",
        quantity: 8,
        supplierId: "SUP-001",
        locationId: "LOC-A-01",
        referenceNo: "GRN-555",
        idempotencyKey: "idemp-key-dup",
      });

      expect(res2.transactionId).toBe(res1.transactionId);
      expect(res2.idempotentReplay).toBe(true);
      // No duplicate row appended!
      expect(repo.transactions.length).toBe(1);
    });

    it("should throw IDEMPOTENCY_CONFLICT when repeating key with differing payload", async () => {
      await txnService.receiveGoods({
        sku: "SP-001",
        quantity: 8,
        supplierId: "SUP-001",
        locationId: "LOC-A-01",
        referenceNo: "GRN-555",
        idempotencyKey: "idemp-conflict-key",
      });

      // Repeat with different quantity (12 instead of 8)
      await expect(
        txnService.receiveGoods({
          sku: "SP-001",
          quantity: 12,
          supplierId: "SUP-001",
          locationId: "LOC-A-01",
          referenceNo: "GRN-555",
          idempotencyKey: "idemp-conflict-key",
        })
      ).rejects.toThrow(/Idempotency key 'idemp-conflict-key' was already used with a different transaction payload\./);
    });
  });
});
