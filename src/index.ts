import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { SERVER_NAME, SERVER_VERSION, WAREHOUSE_SETTINGS } from "./config/constants.js";
import { validateEnv, inspectConfig, type Env } from "./config/env.js";
import { authenticateRequest } from "./mcp/middleware/auth-middleware.js";
import { getCorsHeaders, handleCorsPreflight } from "./mcp/middleware/cors.js";
import { createMcpServer } from "./mcp/server.js";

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

      // 2. Health check endpoint (GET /health or GET /)
      if (url.pathname === "/health" || url.pathname === "/") {
        const configInspection = inspectConfig(env);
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
          // Attach CORS headers to error response
          for (const [key, value] of Object.entries(corsHeaders)) {
            auth.errorResponse.headers.set(key, value);
          }
          return auth.errorResponse;
        }

        // Initialize a stateless MCP server and transport for this request
        const server = createMcpServer(env);
        const transport = new WebStandardStreamableHTTPServerTransport({
          enableJsonResponse: true,
        });

        await server.connect(transport);
        const mcpResponse = await transport.handleRequest(request);

        // Append CORS headers to MCP response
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
