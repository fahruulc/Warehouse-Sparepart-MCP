import { beforeEach, describe, expect, it } from "vitest";
import { InventoryService } from "../../src/domain/services/inventory-service.js";
import { TransactionService } from "../../src/domain/services/transaction-service.js";
import type { ItemMaster, LocationMaster, SupplierMaster } from "../../src/domain/types.js";
import { InMemoryMutationLock } from "../../src/infrastructure/coordination/mutation-lock.js";
import { WarehouseMutexDO } from "../../src/infrastructure/coordination/warehouse-mutex-do.js";
import { InMemoryRepository } from "../fixtures/in-memory-repository.js";

describe("Concurrency & Mutation Locking Suite", () => {
  let repo: InMemoryRepository;
  let invService: InventoryService;
  let txnService: TransactionService;
  let lock: InMemoryMutationLock;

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

  const mockLocation: LocationMaster = {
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
      locations: [mockLocation],
      suppliers: [mockSupplier],
    });
    invService = new InventoryService(repo);
    txnService = new TransactionService(repo, invService);
    lock = new InMemoryMutationLock();

    // Initial seed: 10 units in stock
    await txnService.receiveGoods({
      sku: "SP-001",
      quantity: 10,
      supplierId: "SUP-001",
      locationId: "LOC-A-01",
      referenceNo: "INIT-10",
      idempotencyKey: "seed-concurrent-init",
    });
  });

  describe("1. Prevention of Negative Stock Under Simultaneous Requests", () => {
    it("simultaneous issue requests cannot overspend stock or produce negative balance", async () => {
      // 5 concurrent requests each attempting to issue 3 units (total attempted = 15, available = 10)
      const issueRequests = [1, 2, 3, 4, 5].map((i) =>
        lock
          .withLock("SP-001", async () => {
            return await txnService.issueGoods({
              sku: "SP-001",
              quantity: 3,
              destinationOrDepartment: `Team ${i}`,
              locationId: "LOC-A-01",
              referenceNo: `REQ-CONCUR-${i}`,
              idempotencyKey: `idemp-issue-concur-${i}`,
            });
          })
          .then((res) => ({ success: true, res }))
          .catch((err) => ({ success: false, error: err.message, code: err.code }))
      );

      const results = await Promise.all(issueRequests);

      const successful = results.filter((r) => r.success);
      const failed = results.filter((r) => !r.success);

      // Exactly 3 issues should succeed (3 * 3 = 9 units)
      // The remaining 2 must be rejected with INSUFFICIENT_STOCK because only 1 unit remains!
      expect(successful.length).toBe(3);
      expect(failed.length).toBe(2);

      for (const f of failed) {
        expect(f.code).toBe("INSUFFICIENT_STOCK");
      }

      // Authoritative final stock balance must be exactly 1, NEVER negative!
      const finalBalance = await invService.getStockBalance("SP-001");
      expect(finalBalance.currentStock).toBe(1);
      expect(finalBalance.currentStock).toBeGreaterThanOrEqual(0);
    });
  });

  describe("2. Concurrent Receiving Integrity", () => {
    it("simultaneous receive requests should all execute without losing stock additions", async () => {
      // 5 concurrent receive requests of 2 units each (total = 10 units added to existing 10 = 20)
      const receiveRequests = [1, 2, 3, 4, 5].map((i) =>
        lock.withLock("SP-001", async () => {
          return await txnService.receiveGoods({
            sku: "SP-001",
            quantity: 2,
            supplierId: "SUP-001",
            locationId: "LOC-A-01",
            referenceNo: `GRN-CONCUR-${i}`,
            idempotencyKey: `idemp-rec-concur-${i}`,
          });
        })
      );

      const results = await Promise.all(receiveRequests);
      expect(results.length).toBe(5);

      const finalBalance = await invService.getStockBalance("SP-001");
      expect(finalBalance.currentStock).toBe(20);
      expect(finalBalance.totalReceived).toBe(20);
    });
  });

  describe("3. Concurrent Duplicate Requests & Idempotency", () => {
    it("concurrent duplicate requests with same idempotency key must not create duplicate ledger records", async () => {
      const duplicateKey = "shared-concurrent-key-999";

      // 4 concurrent requests firing with the exact same key and payload
      const requests = [1, 2, 3, 4].map(() =>
        lock.withLock("SP-001", async () => {
          return await txnService.receiveGoods({
            sku: "SP-001",
            quantity: 5,
            supplierId: "SUP-001",
            locationId: "LOC-A-01",
            referenceNo: "GRN-DUP-TEST",
            idempotencyKey: duplicateKey,
          });
        })
      );

      const responses = await Promise.all(requests);

      // All responses should carry the exact same transaction ID
      const firstId = responses[0]!.transactionId;
      for (const res of responses) {
        expect(res.transactionId).toBe(firstId);
      }

      // In the transaction ledger, exactly ONE record should exist for this key
      const txnsWithKey = repo.transactions.filter((t) => t.idempotencyKey === duplicateKey);
      expect(txnsWithKey.length).toBe(1);

      // Stock should only have increased by 5 (10 + 5 = 15)
      const balance = await invService.getStockBalance("SP-001");
      expect(balance.currentStock).toBe(15);
    });
  });

  describe("4. Cloudflare Durable Object Mutex Logic", () => {
    it("WarehouseMutexDO should serialize locks and reject concurrent acquisition", async () => {
      // Mock DurableObjectState and ctx.storage
      const mockStorage = {
        setAlarm: () => Promise.resolve(),
        deleteAlarm: () => Promise.resolve(),
      };
      const mockCtx = {
        storage: mockStorage,
      } as unknown as DurableObjectState;

      const mutexDO = new WarehouseMutexDO(mockCtx, { ENVIRONMENT: "test" } as any);

      const clientA = "worker-isolate-A";
      const clientB = "worker-isolate-B";

      // Client A acquires lock
      const acquiredA = await mutexDO.acquire(clientA, 10000);
      expect(acquiredA).toBe(true);

      const statusA = await mutexDO.getStatus();
      expect(statusA.isLocked).toBe(true);
      expect(statusA.currentHolderId).toBe(clientA);

      // Client B attempts to acquire while locked -> REJECTED
      const acquiredB = await mutexDO.acquire(clientB, 10000);
      expect(acquiredB).toBe(false);

      // Client A releases lock
      const released = await mutexDO.release(clientA);
      expect(released).toBe(true);

      // Now Client B can acquire
      const acquiredBAfter = await mutexDO.acquire(clientB, 10000);
      expect(acquiredBAfter).toBe(true);

      const statusB = await mutexDO.getStatus();
      expect(statusB.currentHolderId).toBe(clientB);
    });

    it("WarehouseMutexDO failsafe alarm clears expired locks automatically", async () => {
      const mockCtx = {
        storage: {
          setAlarm: () => Promise.resolve(),
          deleteAlarm: () => Promise.resolve(),
        },
      } as unknown as DurableObjectState;

      const mutexDO = new WarehouseMutexDO(mockCtx, {} as any);
      await mutexDO.acquire("crashed-worker", 5000);

      // Simulate alarm trigger on expiration
      await mutexDO.alarm();

      const status = await mutexDO.getStatus();
      expect(status.isLocked).toBe(false);
      expect(status.currentHolderId).toBeNull();
    });
  });
});
