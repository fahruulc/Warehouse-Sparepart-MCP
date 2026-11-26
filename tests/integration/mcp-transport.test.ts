import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { beforeEach, describe, expect, it } from "vitest";
import { InventoryService } from "../../src/domain/services/inventory-service.js";
import { OpnameService } from "../../src/domain/services/opname-service.js";
import { TransactionService } from "../../src/domain/services/transaction-service.js";
import type { ItemMaster, LocationMaster, SupplierMaster } from "../../src/domain/types.js";
import { InMemoryMutationLock } from "../../src/infrastructure/coordination/mutation-lock.js";
import { createMcpServer } from "../../src/mcp/server.js";
import type { ToolRegistrationContext } from "../../src/mcp/tools/index.js";
import { InMemoryRepository } from "../fixtures/in-memory-repository.js";

describe("MCP Streamable HTTP Transport Integration", () => {
  let repo: InMemoryRepository;
  let inventoryService: InventoryService;
  let txnService: TransactionService;
  let opnameService: OpnameService;
  let lock: InMemoryMutationLock;
  let context: ToolRegistrationContext;

  const mockItemSP001: ItemMaster = {
    sku: "SP-001",
    itemName: "Hydraulic Filter",
    categoryId: "CAT-FILTER",
    description: "Filter element",
    unit: "PCS",
    minStock: 10,
    reorderQty: 20,
    unitCost: 185000,
    preferredSupplierId: "SUP-001",
    defaultLocationId: "LOC-A-01",
    isActive: true,
    createdAt: "2026-11-01T08:00:00Z",
    updatedAt: "2026-11-01T08:00:00Z",
  };

  const mockItemSP003: ItemMaster = {
    sku: "SP-003",
    itemName: "Bearing 6205",
    categoryId: "CAT-BEARING",
    description: "Ball bearing",
    unit: "PCS",
    minStock: 5,
    reorderQty: 10,
    unitCost: 45000,
    preferredSupplierId: "SUP-003",
    defaultLocationId: "LOC-A-02",
    isActive: true,
    createdAt: "2026-11-01T08:00:00Z",
    updatedAt: "2026-11-01T08:00:00Z",
  };

  const mockLocation: LocationMaster = {
    locationId: "LOC-A-01",
    warehouseCode: "WH-MAIN",
    zone: "A",
    rack: "R01",
    bin: "B01",
    description: "Rack 1 Bin 1",
    isActive: true,
  };

  const mockLocation2: LocationMaster = {
    locationId: "LOC-A-02",
    warehouseCode: "WH-MAIN",
    zone: "A",
    rack: "R01",
    bin: "B02",
    description: "Rack 1 Bin 2",
    isActive: true,
  };

  const mockSupplier: SupplierMaster = {
    supplierId: "SUP-001",
    supplierName: "PT ABC Hydraulic",
    contactName: "Purchasing",
    email: "purchasing@abc.com",
    phone: "123",
    address: "Jakarta",
    isActive: true,
  };

  beforeEach(async () => {
    repo = new InMemoryRepository({
      items: [mockItemSP001, mockItemSP003],
      locations: [mockLocation, mockLocation2],
      suppliers: [mockSupplier],
    });
    inventoryService = new InventoryService(repo);
    txnService = new TransactionService(repo, inventoryService);
    opnameService = new OpnameService(repo, inventoryService);
    lock = new InMemoryMutationLock();

    context = {
      inventoryService,
      transactionService: txnService,
      opnameService,
      repository: repo,
      mutationLock: lock,
    };

    // Seed opening stock: 12 received, 2 issued for SP-001 (balance = 10)
    await txnService.receiveGoods({
      sku: "SP-001",
      quantity: 12,
      supplierId: "SUP-001",
      locationId: "LOC-A-01",
      referenceNo: "OPENING-1",
      idempotencyKey: "seed-init-1",
    });

    await txnService.issueGoods({
      sku: "SP-001",
      quantity: 2,
      destinationOrDepartment: "Maintenance Team",
      locationId: "LOC-A-01",
      referenceNo: "REQ-01",
      idempotencyKey: "seed-init-2",
    });

    // SP-003 has 4 units (below min_stock 5)
    await txnService.receiveGoods({
      sku: "SP-003",
      quantity: 4,
      supplierId: "SUP-001",
      locationId: "LOC-A-02",
      referenceNo: "OPENING-2",
      idempotencyKey: "seed-init-3",
    });
  });

  async function sendMcpRequest(payload: unknown): Promise<{ status: number; body: any }> {
    const server = createMcpServer({ ENVIRONMENT: "test" }, context);
    const transport = new WebStandardStreamableHTTPServerTransport({
      enableJsonResponse: true,
    });
    await server.connect(transport);

    const request = new Request("http://localhost:8787/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      },
      body: JSON.stringify(payload),
    });

    const response = await transport.handleRequest(request);
    const body = await response.json();
    return { status: response.status, body };
  }

  it("should respond to 'initialize' with server capabilities and info", async () => {
    const { status, body } = await sendMcpRequest({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2024-11-05",
        capabilities: {},
        clientInfo: { name: "claude-browser", version: "1.0.0" },
      },
    });

    expect(status).toBe(200);
    expect(body.result.serverInfo.name).toBe("industrial-spare-parts-warehouse-mcp");
    expect(body.result.capabilities.tools).toBeDefined();
  });

  it("should list all 10 tools via 'tools/list'", async () => {
    const { status, body } = await sendMcpRequest({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/list",
      params: {},
    });

    expect(status).toBe(200);
    const toolNames = body.result.tools.map((t: any) => t.name);

    expect(toolNames).toContain("ping");
    expect(toolNames).toContain("search_inventory");
    expect(toolNames).toContain("get_stock_balance");
    expect(toolNames).toContain("list_low_stock_items");
    expect(toolNames).toContain("get_transaction_history");
    expect(toolNames).toContain("get_warehouse_summary");
    expect(toolNames).toContain("receive_goods");
    expect(toolNames).toContain("issue_goods");
    expect(toolNames).toContain("create_stock_opname");
    expect(toolNames).toContain("approve_stock_adjustment");
    expect(toolNames.length).toBe(10);
  });

  it("should execute 'get_stock_balance' via MCP transport and return authoritative stock", async () => {
    const { status, body } = await sendMcpRequest({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: {
        name: "get_stock_balance",
        arguments: { sku: "SP-001" },
      },
    });

    expect(status).toBe(200);
    expect(body.result.content[0].type).toBe("text");
    const parsed = JSON.parse(body.result.content[0].text.split("```json\n")[1]?.split("\n```")[0] || body.result.content[0].text);

    expect(parsed.sku).toBe("SP-001");
    expect(parsed.currentStock).toBe(10);
    expect(parsed.stockStatus).toBe("HEALTHY");
  });

  it("should execute 'list_low_stock_items' via MCP transport", async () => {
    const { status, body } = await sendMcpRequest({
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: {
        name: "list_low_stock_items",
        arguments: {},
      },
    });

    expect(status).toBe(200);
    const text = body.result.content[0].text;
    expect(text).toContain("SP-003");
  });

  it("should execute 'receive_goods' via MCP transport and update balance", async () => {
    const { status, body } = await sendMcpRequest({
      jsonrpc: "2.0",
      id: 5,
      method: "tools/call",
      params: {
        name: "receive_goods",
        arguments: {
          sku: "SP-001",
          quantity: 5,
          supplier_id: "SUP-001",
          location_id: "LOC-A-01",
          reference_no: "GRN-TRANSPORT-1",
          idempotency_key: "transport-rec-k1",
        },
      },
    });

    expect(status).toBe(200);
    const text = body.result.content[0].text;
    expect(text).toContain("Successfully received 5 PCS of SP-001");
    expect(text).toContain("Current stock: 15 PCS");
  });

  it("should execute 'issue_goods' via MCP transport and reject insufficient stock safely", async () => {
    // Current stock is 10. Attempt to issue 15.
    const { status, body } = await sendMcpRequest({
      jsonrpc: "2.0",
      id: 6,
      method: "tools/call",
      params: {
        name: "issue_goods",
        arguments: {
          sku: "SP-001",
          quantity: 15,
          destination_or_department: "Workshop",
          location_id: "LOC-A-01",
          reference_no: "REQ-TRANSPORT-OVER",
          idempotency_key: "transport-iss-over",
        },
      },
    });

    expect(status).toBe(200);
    expect(body.result.isError).toBe(true);
    const errorJson = JSON.parse(body.result.content[0].text);
    expect(errorJson.error).toBe("INSUFFICIENT_STOCK");
    expect(errorJson.message).toContain("Insufficient stock for SKU 'SP-001'");
  });

  it("should execute 'create_stock_opname' and 'approve_stock_adjustment' end-to-end", async () => {
    // 1. Create stock count
    const opnRes = await sendMcpRequest({
      jsonrpc: "2.0",
      id: 7,
      method: "tools/call",
      params: {
        name: "create_stock_opname",
        arguments: {
          sku: "SP-003",
          location_id: "LOC-A-02",
          counted_quantity: 3, // Shortage of 1
          reason: "Periodic verification",
          idempotency_key: "transport-opn-1",
        },
      },
    });

    expect(opnRes.status).toBe(200);
    const opnText = opnRes.body.result.content[0].text;
    const opnIdMatch = opnText.match(/OPN-\d{8}-[A-F0-9]{4}/);
    expect(opnIdMatch).not.toBeNull();
    const opnameId = opnIdMatch![0];

    // 2. Approve adjustment
    const adjRes = await sendMcpRequest({
      jsonrpc: "2.0",
      id: 8,
      method: "tools/call",
      params: {
        name: "approve_stock_adjustment",
        arguments: {
          opname_id: opnameId,
          approval_reason: "Verified lost unit",
          confirmation: true,
          idempotency_key: "transport-adj-1",
        },
      },
    });

    expect(adjRes.status).toBe(200);
    const adjText = adjRes.body.result.content[0].text;
    expect(adjText).toContain("Discrepancy adjustment applied");
    expect(adjText).toContain("ADJUST_OUT");
    expect(adjText).toContain("Resulting Stock: 3 PCS");
  });
});
