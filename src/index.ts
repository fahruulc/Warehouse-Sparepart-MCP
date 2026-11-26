import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { SERVER_NAME, SERVER_VERSION, WAREHOUSE_SETTINGS } from "./config/constants.js";
import { validateEnv, inspectConfig, type Env } from "./config/env.js";
import { InventoryService } from "./domain/services/inventory-service.js";
import { OpnameService } from "./domain/services/opname-service.js";
import { TransactionService } from "./domain/services/transaction-service.js";
import { GoogleAuth } from "./infrastructure/auth/google-auth.js";
import { createMutationLock } from "./infrastructure/coordination/mutation-lock.js";
import { WarehouseMutexDO } from "./infrastructure/coordination/warehouse-mutex-do.js";
import { GoogleSheetsClient } from "./infrastructure/sheets/sheets-client.js";
import { GoogleSheetsRepository } from "./infrastructure/sheets/sheets-repository.js";
import { authenticateRequest } from "./mcp/middleware/auth-middleware.js";
import { getCorsHeaders, handleCorsPreflight } from "./mcp/middleware/cors.js";
import { createMcpServer } from "./mcp/server.js";
import type { ToolRegistrationContext } from "./mcp/tools/index.js";

// Export the Durable Object class for Cloudflare Workers runtime discovery
export { WarehouseMutexDO };

export default {
  async fetch(request: Request, rawEnv: Env, _ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    // 1. Handle CORS preflight
    if (request.method === "OPTIONS") {
      return handleCorsPreflight(request);
    }

    const corsHeaders = getCorsHeaders(request);

    try {
      const env = validateEnv(rawEnv);
      const configInspection = inspectConfig(env);

      // 2. Health check endpoint (GET /health or GET /)
      if (url.pathname === "/health" || url.pathname === "/") {
        return Response.json(
          {
            status: "healthy",
            server: SERVER_NAME,
            version: SERVER_VERSION,
            warehouse: WAREHOUSE_SETTINGS.DEFAULT_WAREHOUSE_CODE,
            timestamp: new Date().toISOString(),
            environment: env.ENVIRONMENT,
            configuration: {
              sheetsConfigured: configInspection.isSheetsConfigured,
              authProtected: configInspection.isAuthProtected,
              durableObjectBound: configInspection.isDurableObjectBound,
            },
          },
          {
            status: 200,
            headers: {
              ...corsHeaders,
              "Content-Type": "application/json",
            },
          }
        );
      }

      // 3. MCP Streamable HTTP endpoint (/mcp, /sse, /messages)
      if (url.pathname.startsWith("/mcp") || url.pathname.startsWith("/sse") || url.pathname.startsWith("/messages")) {
        // Enforce Bearer authentication if configured
        const auth = authenticateRequest(request, env);
        if (!auth.authenticated && auth.errorResponse) {
          for (const [key, value] of Object.entries(corsHeaders)) {
            auth.errorResponse.headers.set(key, value);
          }
          return auth.errorResponse;
        }

        let context: ToolRegistrationContext | undefined = undefined;

        // Initialize Google Sheets and domain services if secrets are configured
        if (configInspection.isSheetsConfigured) {
          const clientEmail = (env.GOOGLE_CLIENT_EMAIL || env.GOOGLE_SERVICE_ACCOUNT_EMAIL)!;
          const privateKey = env.GOOGLE_PRIVATE_KEY!;
          const spreadsheetId = (env.GOOGLE_SHEET_ID || env.GOOGLE_SHEETS_SPREADSHEET_ID)!;

          const googleAuth = new GoogleAuth({
            clientEmail,
            privateKey,
          });

          const sheetsClient = new GoogleSheetsClient({
            spreadsheetId,
            auth: googleAuth,
          });

          const repository = new GoogleSheetsRepository(sheetsClient);
          const inventoryService = new InventoryService(repository);
          const transactionService = new TransactionService(repository, inventoryService);
          const opnameService = new OpnameService(repository, inventoryService);

          // Use Durable Object mutation lock across Worker instances
          const mutationLock = createMutationLock(env);

          context = {
            inventoryService,
            transactionService,
            opnameService,
            repository,
            mutationLock,
          };
        }

        // Initialize stateless MCP server and transport
        const server = createMcpServer(env, context);
        const transport = new WebStandardStreamableHTTPServerTransport({
          enableJsonResponse: true,
        });

        await server.connect(transport);
        const mcpResponse = await transport.handleRequest(request);

        for (const [key, value] of Object.entries(corsHeaders)) {
          mcpResponse.headers.set(key, value);
        }

        return mcpResponse;
      }

      // 4. Route not found
      return Response.json(
        {
          error: "Not Found",
          message: `The path '${url.pathname}' was not found on this server. Available endpoints: GET /health, POST /mcp`,
        },
        {
          status: 404,
          headers: {
            ...corsHeaders,
            "Content-Type": "application/json",
          },
        }
      );
    } catch (err: unknown) {
      const errorMessage = err instanceof Error ? err.message : "An unexpected server error occurred";
      return Response.json(
        {
          error: "Internal Server Error",
          message: errorMessage,
        },
        {
          status: 500,
          headers: {
            ...corsHeaders,
            "Content-Type": "application/json",
          },
        }
      );
    }
  },
};
