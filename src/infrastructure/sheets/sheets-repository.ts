import { DomainError, ERROR_CODES } from "../../domain/errors.js";
import type {
  CategoryMaster,
  InventoryTransaction,
  ItemMaster,
  LocationMaster,
  StockBalance,
  StockHealthStatus,
  StockOpname,
  StockOpnameStatus,
  SupplierMaster,
  TransactionType,
} from "../../domain/types.js";
import { generateOpnameId, generateTransactionId } from "../utils/id-generator.js";
import type { GoogleSheetsClient } from "./sheets-client.js";

export const SHEET_NAMES = {
  ITEMS: "items",
  CATEGORIES: "categories",
  LOCATIONS: "locations",
  SUPPLIERS: "suppliers",
  TRANSACTIONS: "transactions",
  STOCK_OPNAME: "stock_opname",
  STOCK_BALANCES: "stock_balances",
  SETTINGS: "settings",
} as const;

export type SheetName = (typeof SHEET_NAMES)[keyof typeof SHEET_NAMES];

export const EXPECTED_HEADERS: Record<SheetName, readonly string[]> = {
  [SHEET_NAMES.ITEMS]: [
    "sku",
    "item_name",
    "category_id",
    "description",
    "unit",
    "min_stock",
    "reorder_qty",
    "unit_cost",
    "preferred_supplier_id",
    "default_location_id",
    "is_active",
    "created_at",
    "updated_at",
  ],
  [SHEET_NAMES.CATEGORIES]: ["category_id", "category_name", "description", "is_active"],
  [SHEET_NAMES.LOCATIONS]: [
    "location_id",
    "warehouse_code",
    "zone",
    "rack",
    "bin",
    "description",
    "is_active",
  ],
  [SHEET_NAMES.SUPPLIERS]: [
    "supplier_id",
    "supplier_name",
    "contact_name",
    "email",
    "phone",
    "address",
    "is_active",
  ],
  [SHEET_NAMES.TRANSACTIONS]: [
    "transaction_id",
    "transaction_date",
    "transaction_type",
    "sku",
    "quantity",
    "unit_cost",
    "supplier_id",
    "reference_no",
    "destination_or_department",
    "location_id",
    "performed_by",
    "notes",
    "idempotency_key",
    "created_at",
  ],
  [SHEET_NAMES.STOCK_OPNAME]: [
    "opname_id",
    "opname_date",
    "sku",
    "location_id",
    "system_quantity",
    "counted_quantity",
    "variance",
    "reason",
    "status",
    "counted_by",
    "approved_by",
    "created_at",
  ],
  [SHEET_NAMES.STOCK_BALANCES]: [
    "sku",
    "item_name",
    "category_id",
    "unit",
    "min_stock",
    "total_received",
    "total_issued",
    "current_stock",
    "stock_status",
    "default_location_id",
    "last_transaction_at",
  ],
  [SHEET_NAMES.SETTINGS]: ["setting_key", "setting_value", "description"],
};

/**
 * Validates header row against expected contract and returns a column index map.
 */
export function validateAndMapHeaders(
  sheetName: SheetName,
  headerRow: string[] | undefined
): Map<string, number> {
  if (!headerRow || headerRow.length === 0) {
    throw new DomainError(
      ERROR_CODES.VALIDATION_ERROR,
      `Worksheet '${sheetName}' is empty or missing a header row.`
    );
  }

  const normalizedHeaders = headerRow.map((h) => (h ? h.trim().toLowerCase() : ""));
  const headerMap = new Map<string, number>();
  normalizedHeaders.forEach((header, index) => {
    if (header) {
      headerMap.set(header, index);
    }
  });

  const expected = EXPECTED_HEADERS[sheetName];
  const missing = expected.filter((exp) => !headerMap.has(exp.toLowerCase()));

  if (missing.length > 0) {
    throw new DomainError(
      ERROR_CODES.VALIDATION_ERROR,
      `Worksheet '${sheetName}' schema mismatch. Missing required header(s): ${missing.join(", ")}.`
    );
  }

  return headerMap;
}

// Type coercion helpers
export function parseString(val: unknown, fallback = ""): string {
  if (val === null || val === undefined) return fallback;
  return String(val).trim();
}

export function parseNullableString(val: unknown): string | null {
  if (val === null || val === undefined) return null;
  const s = String(val).trim();
  return s.length > 0 ? s : null;
}

export function parseNumber(val: unknown, fallback = 0): number {
  if (val === null || val === undefined) return fallback;
  const cleaned = String(val).replace(/,/g, "").trim();
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : fallback;
}

export function parseNullableNumber(val: unknown): number | null {
  if (val === null || val === undefined) return null;
  const cleaned = String(val).replace(/,/g, "").trim();
  if (cleaned.length === 0) return null;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

export function parseBoolean(val: unknown, fallback = false): boolean {
  if (val === null || val === undefined) return fallback;
  const s = String(val).trim().toUpperCase();
  return s === "TRUE" || s === "1" || s === "YES";
}

export interface ISheetsRepository {
  getItems(options?: { activeOnly?: boolean | undefined; limit?: number | undefined; offset?: number | undefined }): Promise<ItemMaster[]>;
  getItemBySku(sku: string): Promise<ItemMaster | null>;
  getCategories(): Promise<CategoryMaster[]>;
  getLocations(): Promise<LocationMaster[]>;
  getSuppliers(): Promise<SupplierMaster[]>;
  getTransactions(options?: {
    sku?: string | undefined;
    type?: TransactionType | undefined;
    fromDate?: string | undefined;
    toDate?: string | undefined;
    limit?: number | undefined;
    offset?: number | undefined;
  }): Promise<InventoryTransaction[]>;
  getTransactionByIdempotencyKey(key: string): Promise<InventoryTransaction | null>;
  appendTransaction(
    txn: Omit<InventoryTransaction, "transactionId" | "createdAt"> & {
      transactionId?: string;
      createdAt?: string;
    }
  ): Promise<InventoryTransaction>;
  getStockOpnames(): Promise<StockOpname[]>;
  getStockOpnameById(id: string): Promise<StockOpname | null>;
  appendStockOpname(
    opname: Omit<StockOpname, "opnameId" | "createdAt"> & {
      opnameId?: string;
      createdAt?: string;
    }
  ): Promise<StockOpname>;
  getStockBalances(): Promise<StockBalance[]>;
  getSettings(): Promise<Map<string, string>>;
}

export class GoogleSheetsRepository implements ISheetsRepository {
  private client: GoogleSheetsClient;

  constructor(client: GoogleSheetsClient) {
    this.client = client;
  }

  public async getItems(options?: {
    activeOnly?: boolean;
    limit?: number;
    offset?: number;
  }): Promise<ItemMaster[]> {
    const rawRows = await this.client.getValues(`${SHEET_NAMES.ITEMS}!A1:M`);
    if (rawRows.length <= 1) return [];

    const headers = rawRows[0];
    const map = validateAndMapHeaders(SHEET_NAMES.ITEMS, headers);

    const items: ItemMaster[] = [];
    for (let i = 1; i < rawRows.length; i++) {
      const row = rawRows[i] ?? [];
      const sku = parseString(row[map.get("sku")!]);
      if (!sku) continue; // Skip blank rows

      const isActive = parseBoolean(row[map.get("is_active")!], true);
      if (options?.activeOnly && !isActive) continue;

      items.push({
        sku,
        itemName: parseString(row[map.get("item_name")!]),
        categoryId: parseString(row[map.get("category_id")!]),
        description: parseString(row[map.get("description")!]),
        unit: parseString(row[map.get("unit")!]),
        minStock: parseNumber(row[map.get("min_stock")!]),
        reorderQty: parseNumber(row[map.get("reorder_qty")!]),
        unitCost: parseNumber(row[map.get("unit_cost")!]),
        preferredSupplierId: parseNullableString(row[map.get("preferred_supplier_id")!]),
        defaultLocationId: parseString(row[map.get("default_location_id")!]),
        isActive,
        createdAt: parseString(row[map.get("created_at")!]),
        updatedAt: parseString(row[map.get("updated_at")!]),
      });
    }

    const offset = options?.offset ?? 0;
    const limit = options?.limit ?? items.length;
    return items.slice(offset, offset + limit);
  }

  public async getItemBySku(sku: string): Promise<ItemMaster | null> {
    const items = await this.getItems();
    const normalized = sku.trim().toUpperCase();
    return items.find((it) => it.sku.toUpperCase() === normalized) ?? null;
  }

  public async getCategories(): Promise<CategoryMaster[]> {
    const rawRows = await this.client.getValues(`${SHEET_NAMES.CATEGORIES}!A1:D`);
    if (rawRows.length <= 1) return [];

    const map = validateAndMapHeaders(SHEET_NAMES.CATEGORIES, rawRows[0]);
    const categories: CategoryMaster[] = [];

    for (let i = 1; i < rawRows.length; i++) {
      const row = rawRows[i] ?? [];
      const categoryId = parseString(row[map.get("category_id")!]);
      if (!categoryId) continue;

      categories.push({
        categoryId,
        categoryName: parseString(row[map.get("category_name")!]),
        description: parseString(row[map.get("description")!]),
        isActive: parseBoolean(row[map.get("is_active")!], true),
      });
    }

    return categories;
  }

  public async getLocations(): Promise<LocationMaster[]> {
    const rawRows = await this.client.getValues(`${SHEET_NAMES.LOCATIONS}!A1:G`);
    if (rawRows.length <= 1) return [];

    const map = validateAndMapHeaders(SHEET_NAMES.LOCATIONS, rawRows[0]);
    const locations: LocationMaster[] = [];

    for (let i = 1; i < rawRows.length; i++) {
      const row = rawRows[i] ?? [];
      const locationId = parseString(row[map.get("location_id")!]);
      if (!locationId) continue;

      locations.push({
        locationId,
        warehouseCode: parseString(row[map.get("warehouse_code")!]),
        zone: parseString(row[map.get("zone")!]),
        rack: parseString(row[map.get("rack")!]),
        bin: parseString(row[map.get("bin")!]),
        description: parseString(row[map.get("description")!]),
        isActive: parseBoolean(row[map.get("is_active")!], true),
      });
    }

    return locations;
  }

  public async getSuppliers(): Promise<SupplierMaster[]> {
    const rawRows = await this.client.getValues(`${SHEET_NAMES.SUPPLIERS}!A1:G`);
    if (rawRows.length <= 1) return [];

    const map = validateAndMapHeaders(SHEET_NAMES.SUPPLIERS, rawRows[0]);
    const suppliers: SupplierMaster[] = [];

    for (let i = 1; i < rawRows.length; i++) {
      const row = rawRows[i] ?? [];
      const supplierId = parseString(row[map.get("supplier_id")!]);
      if (!supplierId) continue;

      suppliers.push({
        supplierId,
        supplierName: parseString(row[map.get("supplier_name")!]),
        contactName: parseString(row[map.get("contact_name")!]),
        email: parseString(row[map.get("email")!]),
        phone: parseString(row[map.get("phone")!]),
        address: parseString(row[map.get("address")!]),
        isActive: parseBoolean(row[map.get("is_active")!], true),
      });
    }

    return suppliers;
  }

  public async getTransactions(options?: {
    sku?: string;
    type?: TransactionType;
    fromDate?: string;
    toDate?: string;
    limit?: number;
    offset?: number;
  }): Promise<InventoryTransaction[]> {
    const rawRows = await this.client.getValues(`${SHEET_NAMES.TRANSACTIONS}!A1:N`);
    if (rawRows.length <= 1) return [];

    const map = validateAndMapHeaders(SHEET_NAMES.TRANSACTIONS, rawRows[0]);
    const transactions: InventoryTransaction[] = [];

    for (let i = 1; i < rawRows.length; i++) {
      const row = rawRows[i] ?? [];
      const transactionId = parseString(row[map.get("transaction_id")!]);
      if (!transactionId) continue;

      const sku = parseString(row[map.get("sku")!]);
      const txnType = parseString(row[map.get("transaction_type")!]) as TransactionType;
      const date = parseString(row[map.get("transaction_date")!]);

      // Apply filtering
      if (options?.sku && sku.toUpperCase() !== options.sku.trim().toUpperCase()) continue;
      if (options?.type && txnType !== options.type) continue;
      if (options?.fromDate && date < options.fromDate) continue;
      if (options?.toDate && date > options.toDate) continue;

      transactions.push({
        transactionId,
        transactionDate: date,
        transactionType: txnType,
        sku,
        quantity: parseNumber(row[map.get("quantity")!]),
        unitCost: parseNullableNumber(row[map.get("unit_cost")!]),
        supplierId: parseNullableString(row[map.get("supplier_id")!]),
        referenceNo: parseString(row[map.get("reference_no")!]),
        destinationOrDepartment: parseNullableString(row[map.get("destination_or_department")!]),
        locationId: parseString(row[map.get("location_id")!]),
        performedBy: parseString(row[map.get("performed_by")!]),
        notes: parseNullableString(row[map.get("notes")!]),
        idempotencyKey: parseString(row[map.get("idempotency_key")!]),
        createdAt: parseString(row[map.get("created_at")!]),
      });
    }

    // Default: Sort newest first
    transactions.sort((a, b) => b.transactionDate.localeCompare(a.transactionDate));

    const offset = options?.offset ?? 0;
    const limit = options?.limit ?? transactions.length;
    return transactions.slice(offset, offset + limit);
  }

  public async getTransactionByIdempotencyKey(key: string): Promise<InventoryTransaction | null> {
    const rawRows = await this.client.getValues(`${SHEET_NAMES.TRANSACTIONS}!A1:N`);
    if (rawRows.length <= 1) return null;

    const map = validateAndMapHeaders(SHEET_NAMES.TRANSACTIONS, rawRows[0]);
    const targetKey = key.trim();

    for (let i = 1; i < rawRows.length; i++) {
      const row = rawRows[i] ?? [];
      const rowKey = parseString(row[map.get("idempotency_key")!]);
      if (rowKey === targetKey) {
        return {
          transactionId: parseString(row[map.get("transaction_id")!]),
          transactionDate: parseString(row[map.get("transaction_date")!]),
          transactionType: parseString(row[map.get("transaction_type")!]) as TransactionType,
          sku: parseString(row[map.get("sku")!]),
          quantity: parseNumber(row[map.get("quantity")!]),
          unitCost: parseNullableNumber(row[map.get("unit_cost")!]),
          supplierId: parseNullableString(row[map.get("supplier_id")!]),
          referenceNo: parseString(row[map.get("reference_no")!]),
          destinationOrDepartment: parseNullableString(row[map.get("destination_or_department")!]),
          locationId: parseString(row[map.get("location_id")!]),
          performedBy: parseString(row[map.get("performed_by")!]),
          notes: parseNullableString(row[map.get("notes")!]),
          idempotencyKey: rowKey,
          createdAt: parseString(row[map.get("created_at")!]),
        };
      }
    }
    return null;
  }

  public async appendTransaction(
    txn: Omit<InventoryTransaction, "transactionId" | "createdAt"> & {
      transactionId?: string;
      createdAt?: string;
    }
  ): Promise<InventoryTransaction> {
    const transactionId = txn.transactionId ?? generateTransactionId();
    const createdAt = txn.createdAt ?? new Date().toISOString();

    // Fetch header row to guarantee correct column indexing
    const rawHeader = await this.client.getValues(`${SHEET_NAMES.TRANSACTIONS}!A1:N1`);
    const map = validateAndMapHeaders(SHEET_NAMES.TRANSACTIONS, rawHeader[0]);

    // Build row array according to verified column positions
    const row: (string | number | boolean | null)[] = new Array(map.size).fill(null);
    row[map.get("transaction_id")!] = transactionId;
    row[map.get("transaction_date")!] = txn.transactionDate;
    row[map.get("transaction_type")!] = txn.transactionType;
    row[map.get("sku")!] = txn.sku;
    row[map.get("quantity")!] = txn.quantity;
    row[map.get("unit_cost")!] = txn.unitCost ?? "";
    row[map.get("supplier_id")!] = txn.supplierId ?? "";
    row[map.get("reference_no")!] = txn.referenceNo;
    row[map.get("destination_or_department")!] = txn.destinationOrDepartment ?? "";
    row[map.get("location_id")!] = txn.locationId;
    row[map.get("performed_by")!] = txn.performedBy;
    row[map.get("notes")!] = txn.notes ?? "";
    row[map.get("idempotency_key")!] = txn.idempotencyKey;
    row[map.get("created_at")!] = createdAt;

    await this.client.appendValues(`${SHEET_NAMES.TRANSACTIONS}!A:N`, [row]);

    return {
      transactionId,
      transactionDate: txn.transactionDate,
      transactionType: txn.transactionType,
      sku: txn.sku,
      quantity: txn.quantity,
      unitCost: txn.unitCost,
      supplierId: txn.supplierId,
      referenceNo: txn.referenceNo,
      destinationOrDepartment: txn.destinationOrDepartment,
      locationId: txn.locationId,
      performedBy: txn.performedBy,
      notes: txn.notes,
      idempotencyKey: txn.idempotencyKey,
      createdAt,
    };
  }

  public async getStockOpnames(): Promise<StockOpname[]> {
    const rawRows = await this.client.getValues(`${SHEET_NAMES.STOCK_OPNAME}!A1:L`);
    if (rawRows.length <= 1) return [];

    const map = validateAndMapHeaders(SHEET_NAMES.STOCK_OPNAME, rawRows[0]);
    const opnames: StockOpname[] = [];

    for (let i = 1; i < rawRows.length; i++) {
      const row = rawRows[i] ?? [];
      const opnameId = parseString(row[map.get("opname_id")!]);
      if (!opnameId) continue;

      opnames.push({
        opnameId,
        opnameDate: parseString(row[map.get("opname_date")!]),
        sku: parseString(row[map.get("sku")!]),
        locationId: parseString(row[map.get("location_id")!]),
        systemQuantity: parseNumber(row[map.get("system_quantity")!]),
        countedQuantity: parseNumber(row[map.get("counted_quantity")!]),
        variance: parseNumber(row[map.get("variance")!]),
        reason: parseString(row[map.get("reason")!]),
        status: parseString(row[map.get("status")!]) as StockOpnameStatus,
        countedBy: parseString(row[map.get("counted_by")!]),
        approvedBy: parseNullableString(row[map.get("approved_by")!]),
        createdAt: parseString(row[map.get("created_at")!]),
      });
    }

    return opnames;
  }

  public async getStockOpnameById(id: string): Promise<StockOpname | null> {
    const opnames = await this.getStockOpnames();
    const target = id.trim().toUpperCase();
    return opnames.find((o) => o.opnameId.toUpperCase() === target) ?? null;
  }

  public async appendStockOpname(
    opname: Omit<StockOpname, "opnameId" | "createdAt"> & {
      opnameId?: string;
      createdAt?: string;
    }
  ): Promise<StockOpname> {
    const opnameId = opname.opnameId ?? generateOpnameId();
    const createdAt = opname.createdAt ?? new Date().toISOString();

    const rawHeader = await this.client.getValues(`${SHEET_NAMES.STOCK_OPNAME}!A1:L1`);
    const map = validateAndMapHeaders(SHEET_NAMES.STOCK_OPNAME, rawHeader[0]);

    const row: (string | number | boolean | null)[] = new Array(map.size).fill(null);
    row[map.get("opname_id")!] = opnameId;
    row[map.get("opname_date")!] = opname.opnameDate;
    row[map.get("sku")!] = opname.sku;
    row[map.get("location_id")!] = opname.locationId;
    row[map.get("system_quantity")!] = opname.systemQuantity;
    row[map.get("counted_quantity")!] = opname.countedQuantity;
    row[map.get("variance")!] = opname.variance;
    row[map.get("reason")!] = opname.reason;
    row[map.get("status")!] = opname.status;
    row[map.get("counted_by")!] = opname.countedBy;
    row[map.get("approved_by")!] = opname.approvedBy ?? "";
    row[map.get("created_at")!] = createdAt;

    await this.client.appendValues(`${SHEET_NAMES.STOCK_OPNAME}!A:L`, [row]);

    return {
      opnameId,
      opnameDate: opname.opnameDate,
      sku: opname.sku,
      locationId: opname.locationId,
      systemQuantity: opname.systemQuantity,
      countedQuantity: opname.countedQuantity,
      variance: opname.variance,
      reason: opname.reason,
      status: opname.status,
      countedBy: opname.countedBy,
      approvedBy: opname.approvedBy,
      createdAt,
    };
  }

  public async getStockBalances(): Promise<StockBalance[]> {
    const rawRows = await this.client.getValues(`${SHEET_NAMES.STOCK_BALANCES}!A1:K`);
    if (rawRows.length <= 1) return [];

    const map = validateAndMapHeaders(SHEET_NAMES.STOCK_BALANCES, rawRows[0]);
    const balances: StockBalance[] = [];

    for (let i = 1; i < rawRows.length; i++) {
      const row = rawRows[i] ?? [];
      const sku = parseString(row[map.get("sku")!]);
      // Guard against informational text or blank rows (e.g. Row 9 note in Excel template)
      if (!sku || sku.toLowerCase().startsWith("add item")) continue;

      balances.push({
        sku,
        itemName: parseString(row[map.get("item_name")!]),
        categoryId: parseString(row[map.get("category_id")!]),
        unit: parseString(row[map.get("unit")!]),
        minStock: parseNumber(row[map.get("min_stock")!]),
        totalReceived: parseNumber(row[map.get("total_received")!]),
        totalIssued: parseNumber(row[map.get("total_issued")!]),
        currentStock: parseNumber(row[map.get("current_stock")!]),
        stockStatus: parseString(row[map.get("stock_status")!], "HEALTHY") as StockHealthStatus,
        defaultLocationId: parseString(row[map.get("default_location_id")!]),
        lastTransactionAt: parseNullableString(row[map.get("last_transaction_at")!]),
      });
    }

    return balances;
  }

  public async getSettings(): Promise<Map<string, string>> {
    const rawRows = await this.client.getValues(`${SHEET_NAMES.SETTINGS}!A1:C`);
    if (rawRows.length <= 1) return new Map();

    const map = validateAndMapHeaders(SHEET_NAMES.SETTINGS, rawRows[0]);
    const settings = new Map<string, string>();

    for (let i = 1; i < rawRows.length; i++) {
      const row = rawRows[i] ?? [];
      const key = parseString(row[map.get("setting_key")!]);
      if (!key) continue;
      const value = parseString(row[map.get("setting_value")!]);
      settings.set(key, value);
    }

    return settings;
  }
}
