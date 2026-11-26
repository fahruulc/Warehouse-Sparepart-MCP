import { DomainError, ERROR_CODES } from "../errors.js";
import type {
  AuthoritativeStockBalance,
  InventoryTransaction,
  ItemMaster,
  LocationBalance,
  StockHealthStatus,
  WarehouseSummary,
} from "../types.js";
import { roundPrecision } from "../validation.js";
import type { ISheetsRepository } from "../../infrastructure/sheets/sheets-repository.js";

export class InventoryService {
  private repo: ISheetsRepository;

  constructor(repo: ISheetsRepository) {
    this.repo = repo;
  }

  /**
   * Evaluates stock health status based on current balance and minimum stock threshold.
   */
  public evaluateStockStatus(currentStock: number, minStock: number): StockHealthStatus {
    if (currentStock <= 0) {
      return "OUT OF STOCK";
    }
    if (currentStock < minStock) {
      return "LOW STOCK";
    }
    return "HEALTHY";
  }

  /**
   * Computes authoritative inventory balances directly from the transaction ledger.
   * Calculates both warehouse-wide total and bin-location breakdown.
   */
  public calculateStockFromTransactions(
    item: ItemMaster,
    transactions: InventoryTransaction[]
  ): AuthoritativeStockBalance {
    let totalReceived = 0;
    let totalIssued = 0;
    let currentStock = 0;
    let lastTransactionAt: string | null = null;

    const locationMap = new Map<string, { currentStock: number; totalReceived: number; totalIssued: number }>();

    // Process transactions in chronological order for accurate audit tracking
    const sortedTxns = [...transactions].sort((a, b) => a.transactionDate.localeCompare(b.transactionDate));

    for (const txn of sortedTxns) {
      if (txn.sku.toUpperCase() !== item.sku.toUpperCase()) continue;

      const locId = txn.locationId.trim().toUpperCase();
      if (!locationMap.has(locId)) {
        locationMap.set(locId, { currentStock: 0, totalReceived: 0, totalIssued: 0 });
      }
      const locStats = locationMap.get(locId)!;

      const qty = txn.quantity;

      switch (txn.transactionType) {
        case "RECEIVE":
        case "ADJUST_IN":
          totalReceived = roundPrecision(totalReceived + qty);
          currentStock = roundPrecision(currentStock + qty);
          locStats.totalReceived = roundPrecision(locStats.totalReceived + qty);
          locStats.currentStock = roundPrecision(locStats.currentStock + qty);
          break;

        case "ISSUE":
        case "ADJUST_OUT":
          totalIssued = roundPrecision(totalIssued + qty);
          currentStock = roundPrecision(currentStock - qty);
          locStats.totalIssued = roundPrecision(locStats.totalIssued + qty);
          locStats.currentStock = roundPrecision(locStats.currentStock - qty);
          break;
      }

      if (!lastTransactionAt || txn.transactionDate > lastTransactionAt) {
        lastTransactionAt = txn.transactionDate;
      }
    }

    const locations: LocationBalance[] = Array.from(locationMap.entries()).map(([locId, stats]) => ({
      locationId: locId,
      currentStock: stats.currentStock,
      totalReceived: stats.totalReceived,
      totalIssued: stats.totalIssued,
    }));

    // Sort locations alphabetically
    locations.sort((a, b) => a.locationId.localeCompare(b.locationId));

    return {
      sku: item.sku,
      itemName: item.itemName,
      categoryId: item.categoryId,
      unit: item.unit,
      minStock: item.minStock,
      totalReceived,
      totalIssued,
      currentStock,
      stockStatus: this.evaluateStockStatus(currentStock, item.minStock),
      defaultLocationId: item.defaultLocationId,
      locations,
      lastTransactionAt,
    };
  }

  /**
   * Fetches authoritative stock balance for a single SKU.
   */
  public async getStockBalance(sku: string): Promise<AuthoritativeStockBalance> {
    const item = await this.repo.getItemBySku(sku);
    if (!item) {
      throw new DomainError(
        ERROR_CODES.ITEM_NOT_FOUND,
        `Item with SKU '${sku}' does not exist in master records.`
      );
    }

    const transactions = await this.repo.getTransactions({ sku: item.sku });
    return this.calculateStockFromTransactions(item, transactions);
  }

  /**
   * Computes authoritative balances for all items in the catalog.
   */
  public async getAllStockBalances(options?: {
    activeOnly?: boolean;
    categoryId?: string;
  }): Promise<AuthoritativeStockBalance[]> {
    const itemQuery = options?.activeOnly !== undefined ? { activeOnly: options.activeOnly } : undefined;
    const items = await this.repo.getItems(itemQuery);
    const allTransactions = await this.repo.getTransactions();

    // Group transactions by SKU for O(N) aggregation
    const txnsBySku = new Map<string, InventoryTransaction[]>();
    for (const txn of allTransactions) {
      const skuKey = txn.sku.toUpperCase();
      if (!txnsBySku.has(skuKey)) {
        txnsBySku.set(skuKey, []);
      }
      txnsBySku.get(skuKey)!.push(txn);
    }

    const results: AuthoritativeStockBalance[] = [];
    for (const item of items) {
      if (options?.categoryId && item.categoryId.toUpperCase() !== options.categoryId.trim().toUpperCase()) {
        continue;
      }
      const itemTxns = txnsBySku.get(item.sku.toUpperCase()) ?? [];
      results.push(this.calculateStockFromTransactions(item, itemTxns));
    }

    return results;
  }

  /**
   * Lists items where current stock is below minimum stock threshold.
   */
  public async getLowStockItems(options?: {
    categoryId?: string | undefined;
    limit?: number | undefined;
    offset?: number | undefined;
  }): Promise<Array<AuthoritativeStockBalance & { suggestedReorderQty: number }>> {
    const balanceQuery: { activeOnly: boolean; categoryId?: string } = { activeOnly: true };
    if (options?.categoryId) {
      balanceQuery.categoryId = options.categoryId;
    }
    const allBalances = await this.getAllStockBalances(balanceQuery);

    const items = await this.repo.getItems();
    const itemMap = new Map(items.map((it) => [it.sku.toUpperCase(), it]));

    const lowStockItems: Array<AuthoritativeStockBalance & { suggestedReorderQty: number }> = [];

    for (const balance of allBalances) {
      if (balance.currentStock < balance.minStock) {
        const masterItem = itemMap.get(balance.sku.toUpperCase());
        const suggestedReorderQty = masterItem?.reorderQty ?? balance.minStock * 2;
        lowStockItems.push({
          ...balance,
          suggestedReorderQty,
        });
      }
    }

    // Sort by severity (most depleted ratio first)
    lowStockItems.sort((a, b) => {
      const ratioA = a.minStock > 0 ? a.currentStock / a.minStock : a.currentStock;
      const ratioB = b.minStock > 0 ? b.currentStock / b.minStock : b.currentStock;
      return ratioA - ratioB;
    });

    const offset = options?.offset ?? 0;
    const limit = options?.limit ?? lowStockItems.length;
    return lowStockItems.slice(offset, offset + limit);
  }

  /**
   * Calculates overall warehouse operational summary metrics.
   */
  public async getWarehouseSummary(): Promise<WarehouseSummary> {
    const [settings, balances, transactions] = await Promise.all([
      this.repo.getSettings(),
      this.getAllStockBalances({ activeOnly: true }),
      this.repo.getTransactions({ limit: 100 }),
    ]);

    const warehouseCode = settings.get("warehouse_code") ?? "WH-MAIN";

    let totalUnitsOnHand = 0;
    let lowStockCount = 0;
    let outOfStockCount = 0;

    for (const b of balances) {
      totalUnitsOnHand = roundPrecision(totalUnitsOnHand + b.currentStock);
      if (b.stockStatus === "OUT OF STOCK") {
        outOfStockCount++;
      } else if (b.stockStatus === "LOW STOCK") {
        lowStockCount++;
      }
    }

    return {
      warehouseCode,
      totalActiveSkus: balances.length,
      totalUnitsOnHand,
      lowStockCount,
      outOfStockCount,
      recentMovementsCount: transactions.length,
      calculatedAt: new Date().toISOString(),
    };
  }

  /**
   * Searches inventory items matching query against SKU, name, category, or description.
   */
  public async searchInventory(
    query: string,
    options?: { activeOnly?: boolean; limit?: number; offset?: number }
  ): Promise<AuthoritativeStockBalance[]> {
    const q = query.trim().toLowerCase();
    const balanceQuery: { activeOnly?: boolean } = {};
    if (options?.activeOnly !== undefined) {
      balanceQuery.activeOnly = options.activeOnly;
    }
    const allBalances = await this.getAllStockBalances(balanceQuery);

    const filtered = allBalances.filter(
      (b) =>
        b.sku.toLowerCase().includes(q) ||
        b.itemName.toLowerCase().includes(q) ||
        b.categoryId.toLowerCase().includes(q)
    );

    const offset = options?.offset ?? 0;
    const limit = options?.limit ?? filtered.length;
    return filtered.slice(offset, offset + limit);
  }
}
