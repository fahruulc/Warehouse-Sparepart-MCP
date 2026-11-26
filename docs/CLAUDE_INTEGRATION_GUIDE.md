# Claude Integration Guide: Remote Warehouse MCP Connector

This guide explains how to connect **Claude Chat** (Web Browser & Claude Desktop) to the remote **Industrial Spare Parts Warehouse MCP Server** hosted on Cloudflare Workers.

---

## 1. Connector Overview

The Warehouse MCP Server implements the **Model Context Protocol (MCP)** standard over **Streamable HTTP** (`POST /mcp` and `GET /mcp` SSE streams).

- **Protocol Version:** `2024-11-05`
- **Transport Type:** Streamable HTTP / Server-Sent Events (SSE)
- **Authentication:** HTTP Bearer Token (`Authorization: Bearer <MCP_API_TOKEN>`)
- **Deployed Endpoint:**
  ```text
  https://warehouse-sparepart-mcp.fachrurrizhkyalfadillah.workers.dev/mcp
  ```

---

## 2. Configuration for Claude Chat (Web & Desktop)

### Option A: Claude Desktop Configuration (`claude_desktop_config.json`)

If using Claude Desktop with remote SSE / HTTP transport support:

1. Open your Claude Desktop configuration file:
   - **Windows:** `%APPDATA%\Claude\claude_desktop_config.json`
   - **macOS:** `~/Library/Application Support/Claude/claude_desktop_config.json`
   - **Linux:** `~/.config/Claude/claude_desktop_config.json`

2. Add the `warehouse-mcp` server entry under `mcpServers`:
   ```json
   {
     "mcpServers": {
       "warehouse-mcp": {
         "url": "https://warehouse-sparepart-mcp.fachrurrizhkyalfadillah.workers.dev/mcp",
         "headers": {
           "Authorization": "Bearer YOUR_MCP_API_TOKEN"
         }
       }
     }
   }
   ```
   *(Replace `YOUR_MCP_API_TOKEN` with your provisioned secret token).*

3. Restart Claude Desktop. The hammer/tools icon will display all 10 registered warehouse tools.

---

### Option B: Claude Chat (Web Browser Custom Remote MCP Connector)

For Anthropic Claude Web workspaces with Remote MCP Connectors enabled:

1. Navigate to **Claude Settings** → **Developer** or **Connectors / Integrations**.
2. Click **Add New Remote MCP Server**.
3. Fill in the server parameters:
   - **Server Name:** `Industrial Spare Parts Warehouse`
   - **Server URL:** `https://warehouse-sparepart-mcp.fachrurrizhkyalfadillah.workers.dev/mcp`
   - **Transport:** `Streamable HTTP / SSE`
   - **Authentication Type:** `Bearer Token`
   - **Token:** `<YOUR_MCP_API_TOKEN>`
4. Click **Test Connection / Initialize**.
   Claude will execute the protocol handshake (`initialize`) and discover available tools (`tools/list`).

---

## 3. Registered Tool Catalog

| Tool Name | Type | Description |
| :--- | :--- | :--- |
| `search_inventory` | Read | Search items by keyword across SKU, item name, and category. |
| `get_stock_balance` | Read | Inspect authoritative balance and bin locations for a SKU. |
| `list_low_stock_items` | Read | Identify SKUs at or below safety reorder thresholds. |
| `get_transaction_history`| Read | Retrieve audit movements (RECEIVE, ISSUE, ADJUST). |
| `get_warehouse_summary` | Read | Executive warehouse KPIs (active SKUs, units on hand, valuation). |
| `receive_goods` | Write | Record supplier inbound receipt into a storage bin. |
| `issue_goods` | Write | Record outbound issuance to maintenance/work order. |
| `create_stock_opname` | Write | Record physical count session without altering stock. |
| `approve_stock_adjustment` | Write | Reconcile discrepancy by creating signed adjustment transactions. |
| `ping` | System | Healthcheck diagnostic tool. |

---

## 4. Practical Conversation Prompts

Once connected, you can interact with the warehouse naturally. Claude translates your requests into tool calls:

### 1. High-Level Inventory Overview
> *"Claude, can you give me an executive summary of our warehouse stock levels and highlight any items that need reordering?"*
- **Tool Called:** `get_warehouse_summary`, `list_low_stock_items`

### 2. Searching Parts & Checking Bins
> *"Do we have any deep groove ball bearings in stock? Where are they located?"*
- **Tool Called:** `search_inventory(query: "BEARING")` followed by `get_stock_balance(sku: "SP-003")`

### 3. Inbound Receiving (Goods Receipt)
> *"We received 10 units of SP-003 (Bearing 6205) from supplier SUP-001 under PO-2026-901 into bin LOC-A-02. Please record this receiving."*
- **Tool Called:** `receive_goods`
- **Parameters Generated:**
  - `sku`: `"SP-003"`
  - `quantity`: `10`
  - `supplier_id`: `"SUP-001"`
  - `location_id`: `"LOC-A-02"`
  - `reference_no`: `"PO-2026-901"`
  - `idempotency_key`: `uuid()`

### 4. Outbound Issuing (Maintenance Request)
> *"Issue 2 units of SP-003 from LOC-A-02 to the Maintenance Department for work order WO-8842."*
- **Tool Called:** `issue_goods`
- **Parameters Generated:**
  - `sku`: `"SP-003"`
  - `quantity`: `2`
  - `destination_or_department`: `"Maintenance Department"`
  - `location_id`: `"LOC-A-02"`
  - `reference_no`: `"WO-8842"`
  - `idempotency_key`: `uuid()`

### 5. Physical Stock Opname & Adjustment
> *"We conducted physical stock count for SP-003 in bin LOC-A-02 and counted 12 units on hand."*
- **Tool Called:** `create_stock_opname`
- **Response:** Reports discrepancy (e.g., system shows 14, physical shows 12).
- **Follow-up Approval:**
  > *"Please approve and post the stock adjustment of -2 units for opname session OPN-20261126-A1."*
  - **Tool Called:** `approve_stock_adjustment`

---

## 5. Security & Safety Best Practices

1. **Authentication Token Safety**:
   Never paste or commit your `MCP_API_TOKEN` in prompt logs or shared chat sessions.
2. **Explicit Confirmation on Stock Adjustments**:
   Opname counting (`create_stock_opname`) does not mutate inventory. Only `approve_stock_adjustment` writes adjustments to the ledger.
3. **Idempotency Safeguard**:
   Claude automatically provides unique client idempotency keys for mutations. Duplicate network requests return cached receipts without double-counting transactions.
4. **Negative Stock Prevention**:
   If an issuance request exceeds available bin stock, the server rejects the transaction with `INSUFFICIENT_STOCK` and prevents overdraft.
