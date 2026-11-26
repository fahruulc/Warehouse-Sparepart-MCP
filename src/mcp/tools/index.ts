import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { InventoryService } from "../../domain/services/inventory-service.js";
import type { OpnameService } from "../../domain/services/opname-service.js";
import type { TransactionService } from "../../domain/services/transaction-service.js";
import type { IMutationLock } from "../../infrastructure/coordination/mutation-lock.js";
import type { ISheetsRepository } from "../../infrastructure/sheets/sheets-repository.js";
import { registerInventoryTools } from "./inventory-tools.js";
import { registerOpnameTools } from "./opname-tools.js";
import { registerTransactionTools } from "./transaction-tools.js";

export interface ToolRegistrationContext {
  inventoryService: InventoryService;
  transactionService: TransactionService;
  opnameService: OpnameService;
  repository: ISheetsRepository;
  mutationLock: IMutationLock;
}

export function registerAllWarehouseTools(server: McpServer, ctx: ToolRegistrationContext) {
  registerInventoryTools(server, ctx.inventoryService, ctx.repository);
  registerTransactionTools(server, ctx.transactionService, ctx.mutationLock);
  registerOpnameTools(server, ctx.opnameService, ctx.mutationLock);
}
