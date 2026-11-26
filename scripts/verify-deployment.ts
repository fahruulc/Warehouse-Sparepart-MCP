import * as fs from "node:fs";
import * as path from "node:path";

const DEPLOYED_URL = "https://warehouse-sparepart-mcp.fachrurrizhkyalfadillah.workers.dev";

// Read token from .dev.vars safely
function getAuthToken(): string {
  const devVarsPath = path.resolve(process.cwd(), ".dev.vars");
  if (fs.existsSync(devVarsPath)) {
    const content = fs.readFileSync(devVarsPath, "utf-8");
    for (const line of content.split("\n")) {
      const trimmed = line.trim();
      if (trimmed.startsWith("MCP_API_TOKEN=") || trimmed.startsWith("MCP_AUTH_TOKEN=")) {
        const val = trimmed.substring(trimmed.indexOf("=") + 1).trim();
        return val.replace(/^["']|["']$/g, "");
      }
    }
  }
  return process.env.MCP_API_TOKEN || process.env.MCP_AUTH_TOKEN || "";
}

function parseMcpToolResponse(content: any): any {
  if (!content || !content[0] || !content[0].text) return null;
  const rawText: string = content[0].text;
  const match = rawText.match(/```json\s*([\s\S]*?)\s*```/);
  if (match) {
    try {
      return JSON.parse(match[1]);
    } catch {
      // fallback
    }
  }
  try {
    return JSON.parse(rawText);
  } catch {
    return { raw: rawText };
  }
}

interface TestResult {
  step: string;
  success: boolean;
  details: string;
}

const results: TestResult[] = [];

async function runVerification() {
  console.log(`Starting live verification against: ${DEPLOYED_URL}\n`);
  const token = getAuthToken();
  if (!token) {
    console.error("ERROR: No MCP auth token found in .dev.vars or environment");
    process.exit(1);
  }

  // 1. Health Check
  try {
    const res = await fetch(`${DEPLOYED_URL}/health`);
    const data = await res.json() as any;
    const ok = res.status === 200 && data.status === "healthy" && data.configuration.sheetsConfigured === true;
    results.push({
      step: "1. GET /health",
      success: ok,
      details: `HTTP ${res.status} - status: ${data.status}, sheetsConfigured: ${data.configuration?.sheetsConfigured}, mutexBound: ${data.configuration?.durableObjectBound}`,
    });
  } catch (err: any) {
    results.push({ step: "1. GET /health", success: false, details: err.message });
  }

  // 2. Auth rejection (Missing token)
  try {
    const res = await fetch(`${DEPLOYED_URL}/mcp`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
    });
    const ok = res.status === 401;
    results.push({
      step: "2. Reject unauthenticated request",
      success: ok,
      details: `HTTP ${res.status} (expected 401)`,
    });
  } catch (err: any) {
    results.push({ step: "2. Reject unauthenticated request", success: false, details: err.message });
  }

  // 3. Auth rejection (Invalid token)
  try {
    const res = await fetch(`${DEPLOYED_URL}/mcp`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": "Bearer invalid_secret_token_12345",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
    });
    const ok = res.status === 401;
    results.push({
      step: "3. Reject invalid token",
      success: ok,
      details: `HTTP ${res.status} (expected 401)`,
    });
  } catch (err: any) {
    results.push({ step: "3. Reject invalid token", success: false, details: err.message });
  }

  let sessionId: string | undefined;

  async function callMcp(body: Record<string, unknown>): Promise<{ status: number; data: any }> {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${token}`,
      "Accept": "application/json, text/event-stream",
    };
    if (sessionId) {
      headers["mcp-session-id"] = sessionId;
    }

    const res = await fetch(`${DEPLOYED_URL}/mcp`, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    });

    const newSessionId = res.headers.get("mcp-session-id");
    if (newSessionId) {
      sessionId = newSessionId;
    }

    const contentType = res.headers.get("content-type") || "";
    let data: any;
    if (contentType.includes("application/json")) {
      data = await res.json();
    } else {
      const text = await res.text();
      try {
        data = JSON.parse(text);
      } catch {
        data = text;
      }
    }
    return { status: res.status, data };
  }

  // 4. MCP Initialize Handshake
  try {
    const initRes = await callMcp({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2024-11-05",
        capabilities: {},
        clientInfo: { name: "LiveDeploymentVerifier", version: "1.0.0" },
      },
    });

    const hasServerInfo = initRes.data?.result?.serverInfo?.name === "industrial-spare-parts-warehouse-mcp";
    results.push({
      step: "4. MCP Protocol Handshake (initialize)",
      success: initRes.status === 200 && hasServerInfo,
      details: `HTTP ${initRes.status} - server: ${initRes.data?.result?.serverInfo?.name} v${initRes.data?.result?.serverInfo?.version}, protocol: ${initRes.data?.result?.protocolVersion}`,
    });
  } catch (err: any) {
    results.push({ step: "4. MCP Protocol Handshake (initialize)", success: false, details: err.message });
  }

  // 5. Tool Discovery (tools/list)
  let discoveredTools: string[] = [];
  try {
    const toolsRes = await callMcp({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/list",
      params: {},
    });

    const tools = toolsRes.data?.result?.tools || [];
    discoveredTools = tools.map((t: any) => t.name);
    const requiredTools = [
      "search_inventory",
      "get_stock_balance",
      "list_low_stock_items",
      "get_transaction_history",
      "get_warehouse_summary",
      "receive_goods",
      "issue_goods",
      "create_stock_opname",
      "approve_stock_adjustment",
    ];
    const allFound = requiredTools.every((t) => discoveredTools.includes(t));

    results.push({
      step: "5. Tool Discovery (tools/list)",
      success: toolsRes.status === 200 && allFound,
      details: `Discovered ${discoveredTools.length} tools: [${discoveredTools.join(", ")}]`,
    });
  } catch (err: any) {
    results.push({ step: "5. Tool Discovery (tools/list)", success: false, details: err.message });
  }

  // 6. Read Operation: get_warehouse_summary
  try {
    const res = await callMcp({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: {
        name: "get_warehouse_summary",
        arguments: {},
      },
    });

    const parsed = parseMcpToolResponse(res.data?.result?.content);
    const ok = res.status === 200 && parsed?.totalActiveSkus > 0;
    results.push({
      step: "6. Tool Call: get_warehouse_summary",
      success: ok,
      details: `Active SKUs: ${parsed?.totalActiveSkus}, Total Units On Hand: ${parsed?.totalUnitsOnHand}, Low Stock: ${parsed?.lowStockCount}, Out of Stock: ${parsed?.outOfStockCount}`,
    });
  } catch (err: any) {
    results.push({ step: "6. Tool Call: get_warehouse_summary", success: false, details: err.message });
  }

  // 7. Read Operation: search_inventory
  let targetSku = "BRG-6205";
  let targetLocation = "LOC-A-01";
  try {
    const res = await callMcp({
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: {
        name: "search_inventory",
        arguments: { query: "BEARING" },
      },
    });

    const parsed = parseMcpToolResponse(res.data?.result?.content);
    const ok = res.status === 200 && parsed?.totalFound > 0;
    if (parsed?.items?.[0]) {
      targetSku = parsed.items[0].sku;
      targetLocation = parsed.items[0].defaultLocation || parsed.items[0].locations?.[0]?.locationId || targetLocation;
    }
    results.push({
      step: "7. Tool Call: search_inventory ('BEARING')",
      success: ok,
      details: `Found ${parsed?.totalFound} items. First: ${parsed?.items?.[0]?.sku} - ${parsed?.items?.[0]?.itemName} (Stock: ${parsed?.items?.[0]?.currentStock} ${parsed?.items?.[0]?.unit})`,
    });
  } catch (err: any) {
    results.push({ step: "7. Tool Call: search_inventory", success: false, details: err.message });
  }

  // 8. Read Operation: get_stock_balance for item
  let initialBalance = 0;
  let targetUnit = "PCS";
  try {
    const res = await callMcp({
      jsonrpc: "2.0",
      id: 5,
      method: "tools/call",
      params: {
        name: "get_stock_balance",
        arguments: { sku: targetSku },
      },
    });

    const parsed = parseMcpToolResponse(res.data?.result?.content);
    initialBalance = parsed?.currentStock ?? 0;
    targetUnit = parsed?.unit ?? "PCS";
    if (parsed?.locations?.[0]?.locationId) {
      targetLocation = parsed.locations[0].locationId;
    }
    const ok = res.status === 200 && parsed?.sku === targetSku;
    results.push({
      step: `8. Tool Call: get_stock_balance (${targetSku})`,
      success: ok,
      details: `Current stock: ${parsed?.currentStock} ${parsed?.unit}, Status: ${parsed?.stockStatus}, Default Location: ${targetLocation}`,
    });
  } catch (err: any) {
    results.push({ step: "8. Tool Call: get_stock_balance", success: false, details: err.message });
  }

  // 9. Write Operation: receive_goods (controlled test)
  const testIdempotencyKey = `live-deploy-test-${Date.now()}`;
  let receivedTxId = "";
  try {
    const res = await callMcp({
      jsonrpc: "2.0",
      id: 6,
      method: "tools/call",
      params: {
        name: "receive_goods",
        arguments: {
          sku: targetSku,
          location_id: targetLocation,
          quantity: 1,
          supplier_id: "SUP-001",
          reference_no: "PO-VERIFY-001",
          notes: "Live deployment verification test",
          idempotency_key: testIdempotencyKey,
        },
      },
    });

    console.log("DEBUG: receive_goods raw response:", JSON.stringify(res.data, null, 2));

    const parsed = parseMcpToolResponse(res.data?.result?.content);
    receivedTxId = parsed?.transactionId;
    const ok = res.status === 200 && parsed?.success === true && parsed?.currentStock === initialBalance + 1;
    results.push({
      step: `9. Tool Call (Write): receive_goods (+1 ${targetSku})`,
      success: ok,
      details: `TxID: ${receivedTxId}, Prev: ${parsed?.previousStock}, Current: ${parsed?.currentStock} ${parsed?.unit}`,
    });
  } catch (err: any) {
    results.push({ step: "9. Tool Call: receive_goods", success: false, details: err.message });
  }

  // 10. Idempotency test on write operation (repeat exact same request)
  try {
    const res = await callMcp({
      jsonrpc: "2.0",
      id: 7,
      method: "tools/call",
      params: {
        name: "receive_goods",
        arguments: {
          sku: targetSku,
          location_id: targetLocation,
          quantity: 1,
          supplier_id: "SUP-001",
          reference_no: "PO-VERIFY-001",
          notes: "Live deployment verification test (duplicate attempt)",
          idempotency_key: testIdempotencyKey,
        },
      },
    });

    const parsed = parseMcpToolResponse(res.data?.result?.content);
    const ok = res.status === 200 && parsed?.success === true && parsed?.idempotentReplay === true;
    results.push({
      step: `10. Idempotent Retry: receive_goods duplicate rejection/caching`,
      success: ok,
      details: `Idempotent Replay: ${parsed?.idempotentReplay}, Stock unchanged at: ${parsed?.currentStock}`,
    });
  } catch (err: any) {
    results.push({ step: "10. Idempotent Retry", success: false, details: err.message });
  }

  // 11. Write Operation: issue_goods (revert the 1 item received to keep stock unchanged)
  try {
    const res = await callMcp({
      jsonrpc: "2.0",
      id: 8,
      method: "tools/call",
      params: {
        name: "issue_goods",
        arguments: {
          sku: targetSku,
          location_id: targetLocation,
          quantity: 1,
          destination_or_department: "DEPT-MAINTENANCE",
          reference_no: "WO-VERIFY-001",
          notes: "Live deployment verification rollback",
          idempotency_key: `live-deploy-rollback-${Date.now()}`,
        },
      },
    });

    const parsed = parseMcpToolResponse(res.data?.result?.content);
    const ok = res.status === 200 && parsed?.success === true && parsed?.currentStock === initialBalance;
    results.push({
      step: `11. Tool Call (Write): issue_goods (-1 ${targetSku} to restore balance)`,
      success: ok,
      details: `TxID: ${parsed?.transactionId}, Restored Stock: ${parsed?.currentStock} ${parsed?.unit}`,
    });
  } catch (err: any) {
    results.push({ step: "11. Tool Call: issue_goods", success: false, details: err.message });
  }

  // Summary
  console.log("=================================================");
  console.log("       LIVE DEPLOYMENT VERIFICATION RESULTS      ");
  console.log("=================================================");
  let allPassed = true;
  for (const r of results) {
    const symbol = r.success ? "✅ PASS" : "❌ FAIL";
    console.log(`${symbol} | ${r.step}`);
    console.log(`       Details: ${r.details}`);
    if (!r.success) allPassed = false;
  }
  console.log("=================================================");
  console.log(`TOTAL: ${results.filter((r) => r.success).length}/${results.length} PASSED`);
  if (!allPassed) {
    process.exit(1);
  }
}

runVerification();
