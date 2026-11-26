import { z } from "zod";

export const SearchInventoryInputSchema = z.object({
  query: z.string().min(1).describe("Search query for SKU, item name, or category"),
  activeOnly: z.boolean().optional().default(true).describe("Filter only active items (default: true)"),
  limit: z.number().int().min(1).max(100).optional().default(20).describe("Maximum number of results to return (default: 20, max: 100)"),
});

export const GetStockBalanceInputSchema = z.object({
  sku: z.string().optional().describe("Specific SKU to inspect (e.g., 'SP-001')"),
  query: z.string().optional().describe("Item name or category search term if exact SKU is unknown"),
  locationId: z.string().optional().describe("Optional location ID to inspect bin-level stock (e.g., 'LOC-A-01')"),
}).refine((data) => Boolean(data.sku || data.query), {
  message: "Either 'sku' or 'query' must be provided to check stock balance.",
});

export const ListLowStockItemsInputSchema = z.object({
  categoryId: z.string().optional().describe("Optional category ID filter (e.g., 'CAT-FILTER')"),
  limit: z.number().int().min(1).max(100).optional().default(50).describe("Maximum items to return (default: 50, max: 100)"),
});

export const GetTransactionHistoryInputSchema = z.object({
  sku: z.string().optional().describe("Filter movements for a specific SKU"),
  transactionType: z
    .enum(["RECEIVE", "ISSUE", "ADJUST_IN", "ADJUST_OUT"])
    .optional()
    .describe("Filter by transaction type"),
  fromDate: z.string().optional().describe("Start date in ISO 8601 format (e.g., '2026-11-01')"),
  toDate: z.string().optional().describe("End date in ISO 8601 format (e.g., '2026-11-30')"),
  limit: z.number().int().min(1).max(100).optional().default(50).describe("Maximum records to return (default: 50, max: 100)"),
});

export const GetWarehouseSummaryInputSchema = z.object({
  warehouseCode: z.string().optional().describe("Optional warehouse code (defaults to 'WH-MAIN')"),
});

export const ReceiveGoodsInputSchema = z.object({
  sku: z.string().min(1).describe("Unique SKU to receive (e.g., 'SP-001')"),
  quantity: z.number().positive().describe("Positive quantity received (> 0). Whole number for PCS, up to 3 decimals for L/KG"),
  supplierId: z.string().min(1).describe("Active supplier ID delivering goods (e.g., 'SUP-001')"),
  locationId: z.string().min(1).describe("Destination storage bin location ID (e.g., 'LOC-A-01')"),
  referenceNo: z.string().min(1).describe("Goods Receipt Note (GRN) or Delivery Order reference number"),
  unitCost: z.number().nonnegative().optional().describe("Unit cost in IDR"),
  notes: z.string().optional().describe("Operational notes"),
  performedBy: z.string().optional().default("warehouse-operator").describe("Identity recording the movement"),
  idempotencyKey: z.string().min(1).describe("Unique client idempotency key (UUID or unique client transaction ID)"),
});

export const IssueGoodsInputSchema = z.object({
  sku: z.string().min(1).describe("Unique SKU to issue (e.g., 'SP-001')"),
  quantity: z.number().positive().describe("Positive quantity to issue (> 0)"),
  destinationOrDepartment: z.string().min(1).describe("Receiving department, maintenance team, or work order"),
  locationId: z.string().min(1).describe("Storage bin location ID to pick from (e.g., 'LOC-A-01')"),
  referenceNo: z.string().min(1).describe("Material request slip or work order reference number"),
  notes: z.string().optional().describe("Issuance notes or machine tag"),
  performedBy: z.string().optional().default("warehouse-operator").describe("Identity recording the movement"),
  idempotencyKey: z.string().min(1).describe("Unique client idempotency key (UUID or unique client transaction ID)"),
});

export const CreateStockOpnameInputSchema = z.object({
  sku: z.string().min(1).describe("SKU physically counted (e.g., 'SP-003')"),
  locationId: z.string().min(1).describe("Storage bin location ID where count occurred (e.g., 'LOC-A-02')"),
  countedQuantity: z.number().nonnegative().describe("Physical quantity counted (must be >= 0)"),
  reason: z.string().min(1).describe("Reason for physical count (e.g., 'Periodic count', 'Audit discrepancy')"),
  countedBy: z.string().optional().default("warehouse-operator").describe("Staff who performed the count"),
  idempotencyKey: z.string().min(1).describe("Unique client idempotency key"),
});

export const ApproveStockAdjustmentInputSchema = z.object({
  opnameId: z.string().min(1).describe("ID of the COUNTED stock opname record to approve (e.g., 'OPN-20261105-0002')"),
  approvalReason: z.string().min(1).describe("Supervisor justification for applying discrepancy adjustment to ledger"),
  confirmation: z.literal(true).describe("Must be explicitly true to confirm stock adjustment"),
  approvedBy: z.string().optional().default("warehouse-supervisor").describe("Supervisor authorizing the adjustment"),
  idempotencyKey: z.string().min(1).describe("Unique client idempotency key"),
});
