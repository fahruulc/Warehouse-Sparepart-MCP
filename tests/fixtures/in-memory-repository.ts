import type {
  CategoryMaster,
  InventoryTransaction,
  ItemMaster,
  LocationMaster,
  StockBalance,
  StockOpname,
  SupplierMaster,
  TransactionType,
} from "../../src/domain/types.js";
import type { ISheetsRepository } from "../../src/infrastructure/sheets/sheets-repository.js";
import { generateOpnameId, generateTransactionId } from "../../src/infrastructure/utils/id-generator.js";

export class InMemoryRepository implements ISheetsRepository {
  public items: ItemMaster[] = [];
  public categories: CategoryMaster[] = [];
  public locations: LocationMaster[] = [];
  public suppliers: SupplierMaster[] = [];
  public transactions: InventoryTransaction[] = [];
  public stockOpnames: StockOpname[] = [];
  public settings: Map<string, string> = new Map();

  constructor(seed?: {
    items?: ItemMaster[];
    categories?: CategoryMaster[];
    locations?: LocationMaster[];
    suppliers?: SupplierMaster[];
    transactions?: InventoryTransaction[];
    stockOpnames?: StockOpname[];
    settings?: Map<string, string>;
  }) {
    this.items = seed?.items ? [...seed.items] : [];
    this.categories = seed?.categories ? [...seed.categories] : [];
    this.locations = seed?.locations ? [...seed.locations] : [];
    this.suppliers = seed?.suppliers ? [...seed.suppliers] : [];
    this.transactions = seed?.transactions ? [...seed.transactions] : [];
    this.stockOpnames = seed?.stockOpnames ? [...seed.stockOpnames] : [];
    this.settings = seed?.settings ? new Map(seed.settings) : new Map([["warehouse_code", "WH-MAIN"]]);
  }

  public async getItems(options?: { activeOnly?: boolean; limit?: number; offset?: number }): Promise<ItemMaster[]> {
    let result = this.items;
    if (options?.activeOnly) {
      result = result.filter((i) => i.isActive);
    }
    const offset = options?.offset ?? 0;
    const limit = options?.limit ?? result.length;
    return result.slice(offset, offset + limit);
  }

  public async getItemBySku(sku: string): Promise<ItemMaster | null> {
    const target = sku.trim().toUpperCase();
    return this.items.find((i) => i.sku.toUpperCase() === target) ?? null;
  }

  public async getCategories(): Promise<CategoryMaster[]> {
    return [...this.categories];
  }

  public async getLocations(): Promise<LocationMaster[]> {
    return [...this.locations];
  }

  public async getSuppliers(): Promise<SupplierMaster[]> {
    return [...this.suppliers];
  }

  public async getTransactions(options?: {
    sku?: string;
    type?: TransactionType;
    fromDate?: string;
    toDate?: string;
    limit?: number;
    offset?: number;
  }): Promise<InventoryTransaction[]> {
    let result = [...this.transactions];
    if (options?.sku) {
      const targetSku = options.sku.trim().toUpperCase();
      result = result.filter((t) => t.sku.toUpperCase() === targetSku);
    }
    if (options?.type) {
      result = result.filter((t) => t.transactionType === options.type);
    }
    if (options?.fromDate) {
      result = result.filter((t) => t.transactionDate >= options.fromDate!);
    }
    if (options?.toDate) {
      result = result.filter((t) => t.transactionDate <= options.toDate!);
    }

    result.sort((a, b) => b.transactionDate.localeCompare(a.transactionDate));
    const offset = options?.offset ?? 0;
    const limit = options?.limit ?? result.length;
    return result.slice(offset, offset + limit);
  }

  public async getTransactionByIdempotencyKey(key: string): Promise<InventoryTransaction | null> {
    const target = key.trim();
    return this.transactions.find((t) => t.idempotencyKey === target) ?? null;
  }

  public async appendTransaction(
    txn: Omit<InventoryTransaction, "transactionId" | "createdAt"> & {
      transactionId?: string;
      createdAt?: string;
    }
  ): Promise<InventoryTransaction> {
    const record: InventoryTransaction = {
      ...txn,
      transactionId: txn.transactionId ?? generateTransactionId(),
      createdAt: txn.createdAt ?? new Date().toISOString(),
    };
    this.transactions.push(record);
    return record;
  }

  public async getStockOpnames(): Promise<StockOpname[]> {
    return [...this.stockOpnames];
  }

  public async getStockOpnameById(id: string): Promise<StockOpname | null> {
    const target = id.trim().toUpperCase();
    return this.stockOpnames.find((o) => o.opnameId.toUpperCase() === target) ?? null;
  }

  public async appendStockOpname(
    opname: Omit<StockOpname, "opnameId" | "createdAt"> & {
      opnameId?: string;
      createdAt?: string;
    }
  ): Promise<StockOpname> {
    const record: StockOpname = {
      ...opname,
      opnameId: opname.opnameId ?? generateOpnameId(),
      createdAt: opname.createdAt ?? new Date().toISOString(),
    };
    this.stockOpnames.push(record);
    return record;
  }

  public async getStockBalances(): Promise<StockBalance[]> {
    return [];
  }

  public async getSettings(): Promise<Map<string, string>> {
    return new Map(this.settings);
  }
}
