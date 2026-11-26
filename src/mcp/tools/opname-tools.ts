import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { OpnameService } from "../../domain/services/opname-service.js";
import type { IMutationLock } from "../../infrastructure/coordination/mutation-lock.js";
import { formatToolError, formatToolSuccess } from "./tool-helpers.js";

export function registerOpnameTools(
  server: McpServer,
  opnameService: OpnameService,
  mutationLock: IMutationLock
) {
  // 8. create_stock_opname
  server.registerTool(
    "create_stock_opname",
    {
      description: "Log physical stock count (stocktaking). Captures snapshot system balance and variance WITHOUT automatically altering inventory.",
      inputSchema: {
        sku: z.string().min(1).describe("SKU physically counted (e.g., 'SP-003')"),
        location_id: z.string().min(1).describe("Storage bin location ID where count occurred (e.g., 'LOC-A-02')"),
        counted_quantity: z.number().nonnegative().describe("Physical quantity counted (>= 0)"),
        reason: z.string().min(1).describe("Reason for physical count (e.g., 'Periodic count', 'Audit discrepancy')"),
        counted_by: z.string().optional().describe("Staff who performed the count"),
        idempotency_key: z.string().min(1).describe("Unique client idempotency key"),
      },
    },
    async (args) => {
      try {
        const lockKey = `warehouse-opname-${args.sku.toUpperCase()}`;
        const result = await mutationLock.withLock(lockKey, async () => {
          return await opnameService.createStockOpname({
            sku: args.sku,
            locationId: args.location_id,
            countedQuantity: args.counted_quantity,
            reason: args.reason,
            countedBy: args.counted_by,
            idempotencyKey: args.idempotency_key,
          });
        });

        const textSummary = `Stock count recorded (${result.opnameId}) for ${result.sku} at ${result.locationId}. System: ${result.systemQuantity}, Counted: ${result.countedQuantity}, Variance: ${result.variance}. Status: COUNTED (Inventory unchanged).`;

        return formatToolSuccess(
          {
            success: true,
            opnameId: result.opnameId,
            sku: result.sku,
            locationId: result.locationId,
            systemQuantity: result.systemQuantity,
            countedQuantity: result.countedQuantity,
            variance: result.variance,
            status: result.status,
            timestamp: result.timestamp,
          },
          textSummary
        );
      } catch (err) {
        return formatToolError(err);
      }
    }
  );

  // 9. approve_stock_adjustment
  server.registerTool(
    "approve_stock_adjustment",
    {
      description: "Authorized supervisor approval for confirmed stock opname discrepancy. Checks for stale counts and applies ADJUST_IN or ADJUST_OUT to ledger.",
      inputSchema: {
        opname_id: z.string().min(1).describe("ID of the COUNTED stock opname record to approve (e.g., 'OPN-20261105-0002')"),
        approval_reason: z.string().min(1).describe("Supervisor justification for applying discrepancy adjustment"),
        confirmation: z.literal(true).describe("Must be explicitly true to confirm stock adjustment"),
        approved_by: z.string().optional().describe("Supervisor authorizing the adjustment"),
        idempotency_key: z.string().min(1).describe("Unique client idempotency key"),
      },
    },
    async (args) => {
      try {
        const lockKey = `warehouse-adjustment-${args.opname_id.toUpperCase()}`;
        const result = await mutationLock.withLock(lockKey, async () => {
          return await opnameService.approveStockAdjustment({
            opnameId: args.opname_id,
            approvalReason: args.approval_reason,
            confirmation: args.confirmation,
            approvedBy: args.approved_by,
            idempotencyKey: args.idempotency_key,
          });
        });

        const textSummary = `Discrepancy adjustment applied for ${result.opnameId}. Adjustment Type: ${result.adjustmentType}, Quantity: ${result.quantity} ${result.unit}. Resulting Stock: ${result.currentStock} ${result.unit} (Transaction: ${result.transactionId ?? "NONE"}).`;

        return formatToolSuccess(
          {
            success: true,
            opnameId: result.opnameId,
            transactionId: result.transactionId,
            sku: result.sku,
            locationId: result.locationId,
            adjustmentType: result.adjustmentType,
            quantity: result.quantity,
            previousStock: result.previousStock,
            currentStock: result.currentStock,
            unit: result.unit,
            status: result.status,
            timestamp: result.timestamp,
          },
          textSummary
        );
      } catch (err) {
        return formatToolError(err);
      }
    }
  );
}
