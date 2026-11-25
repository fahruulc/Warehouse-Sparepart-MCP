import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { SERVER_NAME, SERVER_VERSION, WAREHOUSE_SETTINGS } from "../config/constants.js";
import type { Env } from "../config/env.js";

/**
 * Factory function to create a configured McpServer instance
 */
export function createMcpServer(_env: Env): McpServer {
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

  return server;
}
