import { describe, expect, it } from "vitest";
import worker from "../../src/index.js";
import { InMemoryRepository } from "../fixtures/in-memory-repository.js";
import { MOCK_SEED_DATA } from "../fixtures/mock-sheets-data.js";
import type { ItemMaster, LocationMaster, SupplierMaster } from "../../src/domain/types.js";
import { InventoryService } from "../../src/domain/services/inventory-service.js";
import { TransactionService } from "../../src/domain/services/transaction-service.js";
import { OpnameService } from "../../src/domain/services/opname-service.js";
import { InMemoryMutationLock } from "../../src/infrastructure/coordination/mutation-lock.js";
import { createMcpServer } from "../../src/mcp/server.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";

describe("Security Validation Suite", () => {
  const secretKey = "-----BEGIN PRIVATE KEY-----\nMIIEvgIBADANBgkqhkiG9w0BAQEFAASCBKgwggSkAgEAAoIBAQC...\n-----END PRIVATE KEY-----";
  const serviceAccount = "warehouse-service@test-project.iam.gserviceaccount.com";
  const mcpToken = "super-secret-mcp-bearer-token-12345";

  describe("1. Authentication & Authorization Enforcement", () => {
    it("should reject unauthenticated requests with 401 when MCP_AUTH_TOKEN is configured", async () => {
      const request = new Request("http://localhost:8787/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
      });

      const response = await worker.fetch(
        request,
        {
          MCP_AUTH_TOKEN: mcpToken,
          ENVIRONMENT: "test",
        },
        {} as ExecutionContext
      );

      expect(response.status).toBe(401);
      const json = await response.json();
      expect(json.error).toBe("Unauthorized");
      expect(response.headers.get("WWW-Authenticate")).toContain("Bearer");
    });

    it("should reject invalid Bearer tokens with 401", async () => {
      const request = new Request("http://localhost:8787/mcp", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer wrong-token-value",
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
      });

      const response = await worker.fetch(
        request,
        {
          MCP_AUTH_TOKEN: mcpToken,
          ENVIRONMENT: "test",
        },
        {} as ExecutionContext
      );

      expect(response.status).toBe(401);
    });

    it("should accept valid Bearer tokens", async () => {
      const request = new Request("http://localhost:8787/mcp", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
          Authorization: `Bearer ${mcpToken}`,
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "test", version: "1.0" } },
        }),
      });

      const response = await worker.fetch(
        request,
        {
          MCP_AUTH_TOKEN: mcpToken,
          ENVIRONMENT: "test",
        },
        {} as ExecutionContext
      );

      expect(response.status).toBe(200);
    });
  });

  describe("2. Credential Protection & Secret Leakage Prevention", () => {
    it("health check endpoint (/health) must never leak secrets or private keys", async () => {
      const request = new Request("http://localhost:8787/health", { method: "GET" });
      const response = await worker.fetch(
        request,
        {
          GOOGLE_SERVICE_ACCOUNT_EMAIL: serviceAccount,
          GOOGLE_PRIVATE_KEY: secretKey,
          GOOGLE_SHEETS_SPREADSHEET_ID: "spreadsheet-id-xyz-987",
          MCP_AUTH_TOKEN: mcpToken,
          ENVIRONMENT: "test",
        },
        {} as ExecutionContext
      );

      expect(response.status).toBe(200);
      const text = await response.text();

      // Verify no secrets appear in the response payload
      expect(text).not.toContain(secretKey);
      expect(text).not.toContain(serviceAccount);
      expect(text).not.toContain(mcpToken);
      expect(text).not.toContain("spreadsheet-id-xyz-987");

      // Verify it only returns boolean configuration indicators
      const json = JSON.parse(text);
      expect(json.configuration.sheetsConfigured).toBe(true);
      expect(json.configuration.authProtected).toBe(true);
    });

    it("error responses must never expose stack traces or Google auth tokens", async () => {
      const request = new Request("http://localhost:8787/unknown-route-trigger-404", { method: "GET" });
      const response = await worker.fetch(
        request,
        {
          GOOGLE_PRIVATE_KEY: secretKey,
          ENVIRONMENT: "test",
        },
        {} as ExecutionContext
      );

      expect(response.status).toBe(404);
      const text = await response.text();
      expect(text).not.toContain("at ");
      expect(text).not.toContain(".ts:");
      expect(text).not.toContain(secretKey);
    });
  });

  describe("3. Impossibility of Arbitrary Spreadsheet Access", () => {
    it("server must only expose the 10 approved tools; no raw cell, range, or SQL tools exist", async () => {
      const repo = new InMemoryRepository();
      const invService = new InventoryService(repo);
      const txnService = new TransactionService(repo, invService);
      const opnService = new OpnameService(repo, invService);
      const lock = new InMemoryMutationLock();

      const server = createMcpServer(
        { ENVIRONMENT: "test" },
        {
          inventoryService: invService,
          transactionService: txnService,
          opnameService: opnService,
          repository: repo,
          mutationLock: lock,
        }
      );

      const transport = new WebStandardStreamableHTTPServerTransport({ enableJsonResponse: true });
      await server.connect(transport);

      const listReq = new Request("http://localhost:8787/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 99, method: "tools/list", params: {} }),
      });

      const listRes = await transport.handleRequest(listReq);
      const listJson = await listRes.json();
      const toolNames: string[] = listJson.result.tools.map((t: any) => t.name);

      // Verify no generic execution tools
      expect(toolNames).not.toContain("execute_sql");
      expect(toolNames).not.toContain("write_cell");
      expect(toolNames).not.toContain("read_range");
      expect(toolNames).not.toContain("eval");

      // Verify all tools are exclusively domain tools
      const allowedTools = new Set([
        "ping",
        "search_inventory",
        "get_stock_balance",
        "list_low_stock_items",
        "get_transaction_history",
        "get_warehouse_summary",
        "receive_goods",
        "issue_goods",
        "create_stock_opname",
        "approve_stock_adjustment",
      ]);

      for (const t of toolNames) {
        expect(allowedTools.has(t)).toBe(true);
      }
    });
  });

  describe("4. Input Validation & Injection Resistance", () => {
    it("should reject malicious SQL-like or malformed inputs without executing", async () => {
      const repo = new InMemoryRepository();
      const invService = new InventoryService(repo);
      const txnService = new TransactionService(repo, invService);
      const opnService = new OpnameService(repo, invService);
      const lock = new InMemoryMutationLock();

      const server = createMcpServer(
        { ENVIRONMENT: "test" },
        {
          inventoryService: invService,
          transactionService: txnService,
          opnameService: opnService,
          repository: repo,
          mutationLock: lock,
        }
      );

      const transport = new WebStandardStreamableHTTPServerTransport({ enableJsonResponse: true });
      await server.connect(transport);

      const maliciousCall = new Request("http://localhost:8787/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 100,
          method: "tools/call",
          params: {
            name: "receive_goods",
            arguments: {
              sku: "'; DROP TABLE items; --",
              quantity: -100, // Invalid negative quantity
              supplier_id: "SUP-001",
              location_id: "LOC-A-01",
              reference_no: "REF-MALICIOUS",
              idempotency_key: "k-malicious",
            },
          },
        }),
      });

      const res = await transport.handleRequest(maliciousCall);
      const json = await res.json();

      // Tool input validation must reject the negative quantity
      expect(json.result.isError).toBe(true);
      expect(json.result.content[0].text).toContain("Number must be greater than 0");
    });
  });
});
