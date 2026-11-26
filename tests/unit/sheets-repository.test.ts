import { describe, expect, it, vi } from "vitest";
import type { GoogleSheetsClient } from "../../src/infrastructure/sheets/sheets-client.js";
import {
  GoogleSheetsRepository,
  SHEET_NAMES,
  validateAndMapHeaders,
} from "../../src/infrastructure/sheets/sheets-repository.js";
import { MOCK_SEED_DATA } from "../fixtures/mock-sheets-data.js";

describe("GoogleSheetsRepository", () => {
  describe("Header Validation", () => {
    it("should accept valid headers and return correct column indexes", () => {
      const headerRow = MOCK_SEED_DATA.items[0]!;
      const map = validateAndMapHeaders(SHEET_NAMES.ITEMS, headerRow);

      expect(map.get("sku")).toBe(0);
      expect(map.get("item_name")).toBe(1);
      expect(map.get("category_id")).toBe(2);
      expect(map.get("is_active")).toBe(10);
      expect(map.get("updated_at")).toBe(12);
    });

    it("should throw VALIDATION_ERROR when required headers are missing", () => {
      const corruptedHeader = ["sku", "item_name", "category_id"]; // Missing description, unit, min_stock, etc.
      expect(() => validateAndMapHeaders(SHEET_NAMES.ITEMS, corruptedHeader)).toThrow(
        /Worksheet 'items' schema mismatch. Missing required header\(s\)/
      );
    });

    it("should throw VALIDATION_ERROR on empty worksheet or undefined header", () => {
      expect(() => validateAndMapHeaders(SHEET_NAMES.ITEMS, [])).toThrow(
        "Worksheet 'items' is empty or missing a header row."
      );
      expect(() => validateAndMapHeaders(SHEET_NAMES.ITEMS, undefined)).toThrow(
        "Worksheet 'items' is empty or missing a header row."
      );
    });
  });

  describe("Data Mapping and Queries", () => {
    function createMockClient(data: Record<string, string[][]>) {
      return {
        getValues: vi.fn().mockImplementation(async (range: string) => {
          const sheetName = range.split("!")[0] as keyof typeof data;
          return data[sheetName] ?? [];
        }),
        appendValues: vi.fn().mockResolvedValue({
          spreadsheetId: "test-sheet",
          updatedRange: "transactions!A10:N10",
          updatedRows: 1,
          updatedColumns: 14,
          updatedCells: 14,
        }),
      } as unknown as GoogleSheetsClient;
    }

    it("should map items with correct types and filters", async () => {
      const client = createMockClient(MOCK_SEED_DATA);
      const repo = new GoogleSheetsRepository(client);

      const items = await repo.getItems();
      expect(items.length).toBe(3);

      const item1 = items[0]!;
      expect(item1.sku).toBe("SP-001");
      expect(item1.itemName).toBe("Hydraulic Filter");
      expect(item1.minStock).toBe(10);
      expect(item1.reorderQty).toBe(20);
      expect(item1.unitCost).toBe(185000);
      expect(item1.isActive).toBe(true);

      const found = await repo.getItemBySku("sp-001");
      expect(found).not.toBeNull();
      expect(found?.itemName).toBe("Hydraulic Filter");

      const notFound = await repo.getItemBySku("NONEXISTENT");
      expect(notFound).toBeNull();
    });

    it("should map categories, locations, and suppliers", async () => {
      const client = createMockClient(MOCK_SEED_DATA);
      const repo = new GoogleSheetsRepository(client);

      const categories = await repo.getCategories();
      expect(categories.length).toBe(3);
      expect(categories[0]?.categoryId).toBe("CAT-FILTER");

      const locations = await repo.getLocations();
      expect(locations.length).toBe(3);
      expect(locations[0]?.locationId).toBe("LOC-A-01");

      const suppliers = await repo.getSuppliers();
      expect(suppliers.length).toBe(2);
      expect(suppliers[0]?.supplierId).toBe("SUP-001");
    });

    it("should query transactions and find by idempotency key", async () => {
      const client = createMockClient(MOCK_SEED_DATA);
      const repo = new GoogleSheetsRepository(client);

      const txns = await repo.getTransactions();
      expect(txns.length).toBe(2);

      const txn1 = await repo.getTransactionByIdempotencyKey("seed-txn-001");
      expect(txn1).not.toBeNull();
      expect(txn1?.transactionId).toBe("TXN-20261101-0001");
      expect(txn1?.transactionType).toBe("RECEIVE");
      expect(txn1?.quantity).toBe(12);

      const missingTxn = await repo.getTransactionByIdempotencyKey("unknown-key");
      expect(missingTxn).toBeNull();
    });

    it("should map stock balances and filter out non-data instruction rows", async () => {
      const client = createMockClient(MOCK_SEED_DATA);
      const repo = new GoogleSheetsRepository(client);

      const balances = await repo.getStockBalances();
      // Should have 1 item, instruction note row filtered out!
      expect(balances.length).toBe(1);
      expect(balances[0]?.sku).toBe("SP-001");
      expect(balances[0]?.currentStock).toBe(10);
      expect(balances[0]?.stockStatus).toBe("HEALTHY");
    });

    it("should map stock opnames and fetch by ID", async () => {
      const client = createMockClient(MOCK_SEED_DATA);
      const repo = new GoogleSheetsRepository(client);

      const opnames = await repo.getStockOpnames();
      expect(opnames.length).toBe(1);
      expect(opnames[0]?.opnameId).toBe("OPN-20261105-0001");
      expect(opnames[0]?.variance).toBe(0);

      const opname = await repo.getStockOpnameById("opn-20261105-0001");
      expect(opname).not.toBeNull();
      expect(opname?.sku).toBe("SP-001");
    });

    it("should map settings into a key-value Map", async () => {
      const client = createMockClient(MOCK_SEED_DATA);
      const repo = new GoogleSheetsRepository(client);

      const settings = await repo.getSettings();
      expect(settings.get("warehouse_code")).toBe("WH-MAIN");
      expect(settings.get("currency")).toBe("IDR");
      expect(settings.get("timezone")).toBe("Asia/Jakarta");
    });

    it("should append a transaction with verified column indexing", async () => {
      const client = createMockClient(MOCK_SEED_DATA);
      const repo = new GoogleSheetsRepository(client);

      const newTxn = await repo.appendTransaction({
        transactionDate: "2026-11-26T12:00:00Z",
        transactionType: "RECEIVE",
        sku: "SP-001",
        quantity: 15,
        unitCost: 185000,
        supplierId: "SUP-001",
        referenceNo: "GRN-2026-001",
        destinationOrDepartment: null,
        locationId: "LOC-A-01",
        performedBy: "operator",
        notes: "Restock hydraulic filters",
        idempotencyKey: "test-idemp-key-999",
      });

      expect(newTxn.transactionId).toMatch(/^TXN-\d{8}-[A-F0-9]{4}$/);
      expect(newTxn.sku).toBe("SP-001");
      expect(newTxn.quantity).toBe(15);
      expect(client.appendValues).toHaveBeenCalledWith(
        "transactions!A:N",
        expect.arrayContaining([
          expect.arrayContaining(["SP-001", 15, "RECEIVE", "test-idemp-key-999"]),
        ])
      );
    });

    it("should append a stock opname record", async () => {
      const client = createMockClient(MOCK_SEED_DATA);
      const repo = new GoogleSheetsRepository(client);

      const newOpname = await repo.appendStockOpname({
        opnameDate: "2026-11-26T14:00:00Z",
        sku: "SP-003",
        locationId: "LOC-A-02",
        systemQuantity: 4,
        countedQuantity: 3,
        variance: -1,
        reason: "Physical count discrepancy",
        status: "COUNTED",
        countedBy: "operator",
        approvedBy: null,
      });

      expect(newOpname.opnameId).toMatch(/^OPN-\d{8}-[A-F0-9]{4}$/);
      expect(newOpname.sku).toBe("SP-003");
      expect(newOpname.variance).toBe(-1);
      expect(client.appendValues).toHaveBeenCalledWith(
        "stock_opname!A:L",
        expect.arrayContaining([
          expect.arrayContaining(["SP-003", "COUNTED", -1]),
        ])
      );
    });
  });
});
