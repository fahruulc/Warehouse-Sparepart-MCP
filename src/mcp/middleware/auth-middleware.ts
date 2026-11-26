import type { Env } from "../../config/env.js";

/**
 * Constant-time string comparison to prevent timing attacks
 */
function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) {
    return false;
  }
  let result = 0;
  for (let i = 0; i < a.length; i++) {
    result |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return result === 0;
}

export function authenticateRequest(request: Request, env: Env): { authenticated: boolean; errorResponse?: Response } {
  const expectedToken = env.MCP_API_TOKEN || env.MCP_AUTH_TOKEN;

  // If no auth token is configured in environment, allow access (open/development mode)
  if (!expectedToken || expectedToken.trim().length === 0) {
    return { authenticated: true };
  }

  const authHeader = request.headers.get("Authorization");
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return {
      authenticated: false,
      errorResponse: Response.json(
        {
          error: "Unauthorized",
          message: "Missing or malformed Authorization header. Expected 'Bearer <token>'.",
        },
        {
          status: 401,
          headers: {
            "WWW-Authenticate": 'Bearer realm="Warehouse MCP"',
            "Content-Type": "application/json",
          },
        }
      ),
    };
  }

  const providedToken = authHeader.substring(7).trim();
  if (!constantTimeEqual(providedToken, expectedToken)) {
    return {
      authenticated: false,
      errorResponse: Response.json(
        {
          error: "Unauthorized",
          message: "Invalid authentication token.",
        },
        {
          status: 401,
          headers: {
            "WWW-Authenticate": 'Bearer realm="Warehouse MCP"',
            "Content-Type": "application/json",
          },
        }
      ),
    };
  }

  return { authenticated: true };
}
