import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { TransactionService } from "../../domain/services/transaction-service.js";
import type { IMutationLock } from "../../infrastructure/coordination/mutation-lock.js";
import { formatToolError, formatToolSuccess } from "./tool-helpers.js";

export function registerTransactionTools(
  server: McpServer,
  transactionService: TransactionService,
  mutationLock: IMutationLock
) {
  // 6. receive_goods
  server.registerTool(
    "receive_goods",
    {
      description: "Record inbound spare parts receiving from a supplier into a designated storage bin.",
      inputSchema: {
        sku: z.string().min(1).describe("Unique SKU to receive (e.g., 'SP-001')"),
        quantity: z.number().positive().describe("Positive quantity received (> 0)"),
        supplier_id: z.string().min(1).describe("Active supplier ID (e.g., 'SUP-001')"),
        location_id: z.string().min(1).describe("Destination storage bin location ID (e.g., 'LOC-A-01')"),
        reference_no: z.string().min(1).describe("Goods Receipt Note (GRN) or Delivery Order reference number"),
        unit_cost: z.number().nonnegative().optional().describe("Unit cost in IDR"),
        notes: z.string().optional().describe("Operational notes"),
        performed_by: z.string().optional().describe("Identity recording the movement"),
        idempotency_key: z.string().min(1).describe("Unique client idempotency key"),
      },
    },
    async (args) => {
      try {
        const lockKey = `warehouse-mutation-${args.sku.toUpperCase()}`;
        const result = await mutationLock.withLock(lockKey, async () => {
          return await transactionService.receiveGoods({
            sku: args.sku,
            quantity: args.quantity,
            supplierId: args.supplier_id,
            locationId: args.location_id,
            referenceNo: args.reference_no,
            unitCost: args.unit_cost,
            notes: args.notes,
            performedBy: args.performed_by,
            idempotencyKey: args.idempotency_key,
          });
        });

        const textSummary = `Successfully received ${result.quantity} ${result.unit} of ${result.sku} into ${result.locationId}. Current stock: ${result.currentStock} ${result.unit} (Transaction: ${result.transactionId}).`;

        return formatToolSuccess(
          {
            success: true,
            transactionId: result.transactionId,
            sku: result.sku,
            transactionType: result.transactionType,
            quantity: result.quantity,
            locationId: result.locationId,
            previousStock: result.previousStock,
            currentStock: result.currentStock,
            unit: result.unit,
            timestamp: result.timestamp,
            idempotentReplay: result.idempotentReplay ?? false,
          },
          textSummary
        );
      } catch (err) {
        return formatToolError(err);
      }
    }
  );

  // 7. issue_goods
  server.registerTool(
    "issue_goods",
    {
      description: "Record outbound issuance of spare parts to a department or work order from a designated storage bin.",
      inputSchema: {
        sku: z.string().min(1).describe("Unique SKU to issue (e.g., 'SP-001')"),
        quantity: z.number().positive().describe("Positive quantity to issue (> 0)"),
        destination_or_department: z.string().min(1).describe("Recipient department, maintenance team, or work order"),
        location_id: z.string().min(1).describe("Storage bin location ID to pick from (e.g., 'LOC-A-01')"),
        reference_no: z.string().min(1).describe("Material request slip or work order reference number"),
        notes: z.string().optional().describe("Issuance notes"),
        performed_by: z.string().optional().describe("Identity recording the movement"),
        idempotency_key: z.string().min(1).describe("Unique client idempotency key"),
      },
    },
    async (args) => {
      try {
        const lockKey = `warehouse-mutation-${args.sku.toUpperCase()}`;
        const result = await mutationLock.withLock(lockKey, async () => {
          return await transactionService.issueGoods({
            sku: args.sku,
            quantity: args.quantity,
            destinationOrDepartment: args.destination_or_department,
            locationId: args.location_id,
            referenceNo: args.reference_no,
            notes: args.notes,
            performedBy: args.performed_by,
            idempotencyKey: args.idempotency_key,
          });
        });

        const textSummary = `Successfully issued ${result.quantity} ${result.unit} of ${result.sku} from ${result.locationId} to ${args.destination_or_department}. Remaining stock: ${result.currentStock} ${result.unit} (Transaction: ${result.transactionId}).`;

        return formatToolSuccess(
          {
            success: true,
            transactionId: result.transactionId,
            sku: result.sku,
            transactionType: result.transactionType,
            quantity: result.quantity,
            locationId: result.locationId,
            previousStock: result.previousStock,
            currentStock: result.currentStock,
            unit: result.unit,
            timestamp: result.timestamp,
            idempotentReplay: result.idempotentReplay ?? false,
          },
          textSummary
        );
      } catch (err) {
        return formatToolError(err);
      }
    }
  );
}
