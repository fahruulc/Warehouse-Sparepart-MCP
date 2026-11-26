import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { InventoryService } from "../../domain/services/inventory-service.js";
import type { ISheetsRepository } from "../../infrastructure/sheets/sheets-repository.js";
import { formatToolError, formatToolSuccess } from "./tool-helpers.js";

export function registerInventoryTools(
  server: McpServer,
  inventoryService: InventoryService,
  repo: ISheetsRepository
) {
  // 1. search_inventory
  server.registerTool(
    "search_inventory",
    {
      description: "Search spare parts inventory by SKU, name, or category.",
      inputSchema: {
        query: z.string().min(1).describe("Search keyword for SKU, item name, or category"),
        active_only: z.boolean().optional().describe("Filter only active items (default: true)"),
        limit: z.number().int().min(1).max(100).optional().describe("Maximum items to return (default: 20, max: 100)"),
      },
    },
    async ({ query, active_only, limit }) => {
      try {
        const results = await inventoryService.searchInventory(query, {
          activeOnly: active_only ?? true,
          limit: limit ?? 20,
        });

        const summary = `Found ${results.length} item(s) matching query '${query}'.`;
        return formatToolSuccess(
          {
            query,
            totalFound: results.length,
            items: results.map((item) => ({
              sku: item.sku,
              itemName: item.itemName,
              category: item.categoryId,
              unit: item.unit,
              currentStock: item.currentStock,
              minStock: item.minStock,
              stockStatus: item.stockStatus,
              defaultLocation: item.defaultLocationId,
              locations: item.locations,
            })),
          },
          summary
        );
      } catch (err) {
        return formatToolError(err);
      }
    }
  );

  // 2. get_stock_balance
  server.registerTool(
    "get_stock_balance",
    {
      description: "Retrieve authoritative stock balance for a specific SKU or search term, including bin location breakdown.",
      inputSchema: {
        sku: z.string().optional().describe("Specific SKU to inspect (e.g., 'SP-001')"),
        query: z.string().optional().describe("Keyword search if exact SKU is unknown"),
        location_id: z.string().optional().describe("Optional location ID to inspect bin-level stock (e.g., 'LOC-A-01')"),
      },
    },
    async ({ sku, query, location_id }) => {
      try {
        if (!sku && !query) {
          return formatToolError(new Error("Either 'sku' or 'query' must be supplied to check stock balance."));
        }

        if (sku) {
          const balance = await inventoryService.getStockBalance(sku);
          let filteredLocations = balance.locations;
          if (location_id) {
            filteredLocations = balance.locations.filter(
              (l) => l.locationId.toUpperCase() === location_id.trim().toUpperCase()
            );
          }

          const summary = `SKU ${balance.sku} (${balance.itemName}): Current stock is ${balance.currentStock} ${balance.unit} [Status: ${balance.stockStatus}].`;
          return formatToolSuccess(
            {
              sku: balance.sku,
              itemName: balance.itemName,
              category: balance.categoryId,
              unit: balance.unit,
              currentStock: balance.currentStock,
              totalReceived: balance.totalReceived,
              totalIssued: balance.totalIssued,
              minStock: balance.minStock,
              stockStatus: balance.stockStatus,
              defaultLocation: balance.defaultLocationId,
              locations: filteredLocations,
              lastTransactionAt: balance.lastTransactionAt,
              calculatedAt: new Date().toISOString(),
            },
            summary
          );
        }

        // Fallback: search query
        const matches = await inventoryService.searchInventory(query!, { limit: 10 });
        const summary = `Found ${matches.length} matching balance record(s) for '${query}'.`;
        return formatToolSuccess(
          {
            query,
            totalFound: matches.length,
            balances: matches,
            calculatedAt: new Date().toISOString(),
          },
          summary
        );
      } catch (err) {
        return formatToolError(err);
      }
    }
  );

  // 3. list_low_stock_items
  server.registerTool(
    "list_low_stock_items",
    {
      description: "List inventory items with stock below minimum threshold, including depleted zero-stock items.",
      inputSchema: {
        category_id: z.string().optional().describe("Optional category ID filter (e.g., 'CAT-FILTER')"),
        limit: z.number().int().min(1).max(100).optional().describe("Maximum items to return (default: 50, max: 100)"),
      },
    },
    async ({ category_id, limit }) => {
      try {
        const lowStock = await inventoryService.getLowStockItems({
          categoryId: category_id,
          limit: limit ?? 50,
        });

        const summary = `Alert: ${lowStock.length} item(s) are currently below minimum stock threshold.`;
        return formatToolSuccess(
          {
            totalLowStockItems: lowStock.length,
            items: lowStock.map((item) => ({
              sku: item.sku,
              itemName: item.itemName,
              category: item.categoryId,
              unit: item.unit,
              currentStock: item.currentStock,
              minStock: item.minStock,
              suggestedReorderQty: item.suggestedReorderQty,
              stockStatus: item.stockStatus,
              defaultLocation: item.defaultLocationId,
            })),
            timestamp: new Date().toISOString(),
          },
          summary
        );
      } catch (err) {
        return formatToolError(err);
      }
    }
  );

  // 4. get_transaction_history
  server.registerTool(
    "get_transaction_history",
    {
      description: "List stock movements from the append-only ledger (RECEIVE, ISSUE, ADJUST_IN, ADJUST_OUT).",
      inputSchema: {
        sku: z.string().optional().describe("Filter movements by SKU"),
        transaction_type: z
          .enum(["RECEIVE", "ISSUE", "ADJUST_IN", "ADJUST_OUT"])
          .optional()
          .describe("Filter by transaction type"),
        from_date: z.string().optional().describe("Start date in ISO format (YYYY-MM-DD)"),
        to_date: z.string().optional().describe("End date in ISO format (YYYY-MM-DD)"),
        limit: z.number().int().min(1).max(100).optional().describe("Maximum records to return (default: 50, max: 100)"),
      },
    },
    async ({ sku, transaction_type, from_date, to_date, limit }) => {
      try {
        const txns = await repo.getTransactions({
          sku,
          type: transaction_type,
          fromDate: from_date,
          toDate: to_date,
          limit: limit ?? 50,
        });

        const summary = `Retrieved ${txns.length} stock ledger transaction(s).`;
        return formatToolSuccess(
          {
            totalRecords: txns.length,
            transactions: txns,
            filters: {
              sku: sku ?? null,
              transactionType: transaction_type ?? null,
              fromDate: from_date ?? null,
              toDate: to_date ?? null,
            },
          },
          summary
        );
      } catch (err) {
        return formatToolError(err);
      }
    }
  );

  // 5. get_warehouse_summary
  server.registerTool(
    "get_warehouse_summary",
    {
      description: "Return high-level warehouse metrics: total active SKUs, total units on hand, and stock health counts.",
      inputSchema: {
        warehouse_code: z.string().optional().describe("Optional warehouse code (defaults to 'WH-MAIN')"),
      },
    },
    async () => {
      try {
        const summary = await inventoryService.getWarehouseSummary();
        const textSummary = `Warehouse ${summary.warehouseCode} Summary: ${summary.totalActiveSkus} active SKUs, ${summary.totalUnitsOnHand} total units on hand, ${summary.lowStockCount} low-stock, ${summary.outOfStockCount} out-of-stock.`;

        return formatToolSuccess(summary, textSummary);
      } catch (err) {
        return formatToolError(err);
      }
    }
  );
}
