import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { SERVER_NAME, SERVER_VERSION, WAREHOUSE_SETTINGS } from "../config/constants.js";
import type { Env } from "../config/env.js";
import { registerAllWarehouseTools, type ToolRegistrationContext } from "./tools/index.js";

/**
 * Factory function to create a configured McpServer instance
 */
export function createMcpServer(_env: Env, context?: ToolRegistrationContext): McpServer {
  const server = new McpServer({
    name: SERVER_NAME,
    version: SERVER_VERSION,
  });

  // Diagnostic ping tool
  server.registerTool(
    "ping",
    {
      description: "Ping the Industrial Spare Parts Warehouse MCP Server to verify connectivity and runtime status.",
      inputSchema: {
        echo: z.string().optional().describe("Optional message to echo back"),
      },
    },
    async ({ echo }) => {
      return {
        content: [
          {
            type: "text" as const,
            text: JSON.stringify(
              {
                status: "pong",
                server: SERVER_NAME,
                version: SERVER_VERSION,
                warehouseCode: WAREHOUSE_SETTINGS.DEFAULT_WAREHOUSE_CODE,
                echo: echo ?? null,
                timestamp: new Date().toISOString(),
              },
              null,
              2
            ),
          },
        ],
      };
    }
  );

  // Register all 9 operational warehouse tools if context is provided
  if (context) {
    registerAllWarehouseTools(server, context);
  }

  return server;
}
