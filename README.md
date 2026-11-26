# Industrial Spare Parts Warehouse MCP Server

Enterprise-grade **Model Context Protocol (MCP)** server for industrial spare parts inventory management, built for **Cloudflare Workers** with **Google Sheets API v4** as an append-only relational ledger and **Cloudflare Durable Objects** for serial mutation locking.

---

## Architecture Overview

```
Claude Chat / MCP Client (Desktop & Web)
               │ (Streamable HTTP / SSE + Bearer Auth)
               ▼
┌─────────────────────────────────────────────────────────────┐
│                 Cloudflare Worker Runtime                   │
│                                                             │
│  ┌───────────────────────┐       ┌───────────────────────┐  │
│  │    CORS & Auth Gate   │       │   MCP Protocol Layer  │  │
│  │ (Constant-time Token) │       │ (Streamable Transport)│  │
│  └───────────┬───────────┘       └───────────┬───────────┘  │
│              │                               │              │
│              ▼                               ▼              │
│  ┌───────────────────────────────────────────────────────┐  │
│  │                 Warehouse Domain Layer                │  │
│  │  - InventoryService      - TransactionService         │  │
│  │  - OpnameService         - Stock Ledger Integrity     │  │
│  └───────────────────────────┬───────────────────────────┘  │
│                              │                              │
│              ┌───────────────┴───────────────┐              │
│              ▼                               ▼              │
│  ┌───────────────────────┐       ┌───────────────────────┐  │
│  │  Cloudflare Durable   │       │  Google Sheets Client │  │
│  │  Object Mutex Lock    │       │  (Web Crypto JWT Auth)│  │
│  └───────────────────────┘       └───────────┬───────────┘  │
└──────────────────────────────────────────────┼──────────────┘
                                               ▼
                                  Google Sheets API v4
                          (items, locations, transactions, etc.)
```

---

## Key Features

- **Strict Protocol Compliance**: Implements official `@modelcontextprotocol/sdk` (v1.32+) over Streamable HTTP (`/mcp`) with SSE event streaming.
- **Append-Only Double-Entry Ledger**: Stock balances are dynamically computed from transactions (`RECEIVE + ADJUST_IN - ISSUE - ADJUST_OUT`).
- **Distributed Concurrency Control**: Cloudflare Durable Objects (`WarehouseMutexDO`) serialize writes per SKU with TTL alarms to eliminate Google Sheets race conditions.
- **Idempotency Protection**: Every mutation requires a client idempotency key. Duplicate submissions replay previous results without double-writing.
- **Zero-Dependency Web Crypto Auth**: RS256 JWT service account token generator running entirely inside Cloudflare Workers without external dependencies.
- **Strict Data Validation**: Decimal vs integer unit validation (`PCS` rejects decimals; `L` allows decimals), negative-stock prevention, and stale opname count detection.

---

## Live Deployment Status

- **Live Endpoint URL**: `https://warehouse-sparepart-mcp.fachrurrizhkyalfadillah.workers.dev`
- **Health Check**: `GET /health`
- **MCP Endpoint**: `POST /mcp`
- **Protocol Version**: `2024-11-05`
- **Test Suite**: 76 automated tests passing across 12 test suites (`npm test`).

---

## MCP Tools Catalog

| Tool | Category | Input Schema | Purpose |
| :--- | :--- | :--- | :--- |
| `search_inventory` | Read | `query`, `active_only`, `limit` | Full-text search across SKU, description, category. |
| `get_stock_balance` | Read | `sku`, `query`, `location_id` | Authoritative stock balance with bin breakdown. |
| `list_low_stock_items` | Read | `category_id`, `limit` | SKUs at or below minimum reorder thresholds. |
| `get_transaction_history`| Read | `sku`, `transaction_type`, dates | Historical audit log from append-only ledger. |
| `get_warehouse_summary` | Read | `warehouse_code` | KPIs: active SKUs, total units on hand, low stock count. |
| `receive_goods` | Write | `sku`, `quantity`, `supplier_id`, `location_id`, `reference_no`, `idempotency_key` | Inbound receiving from supplier into designated bin. |
| `issue_goods` | Write | `sku`, `quantity`, `destination_or_department`, `location_id`, `reference_no`, `idempotency_key` | Outbound stock issuance (prevents negative balance). |
| `create_stock_opname` | Write | `items: [{sku, location_id, physical_qty}]`, `opname_date`, `performed_by` | Physical stocktaking session (does not mutate stock). |
| `approve_stock_adjustment` | Write | `opname_id`, `approved_by`, `reason` | Posts reconciling `ADJUST_IN` / `ADJUST_OUT` movements. |
| `ping` | System | None | Diagnostic latency and server status tool. |

---

## Getting Started

### Local Development Setup

1. **Clone repository and install dependencies**:
   ```bash
   git clone https://github.com/FachrurRizhky/Warehouse-Sparepart-MCP.git
   cd Warehouse-Sparepart-MCP
   npm install
   ```

2. **Configure local environment**:
   Copy `.env.example` to `.dev.vars`:
   ```bash
   cp .env.example .dev.vars
   ```
   Add your Google Service Account email, private key, spreadsheet ID, and MCP API token.

3. **Start local development server**:
   ```bash
   npm run dev
   ```

4. **Run automated test suites**:
   ```bash
   npm test
   ```

5. **Run live deployment verification**:
   ```bash
   npx tsx scripts/verify-deployment.ts
   ```

---

## Documentation

- [Deployment Guide](file:///d:/Fachrur%20Rizhky/Content/Warehouse-Sparepart-MCP/docs/DEPLOYMENT_GUIDE.md): Complete guide to Cloudflare Workers setup, secret management, and rollback.
- [Claude Integration Guide](file:///d:/Fachrur%20Rizhky/Content/Warehouse-Sparepart-MCP/docs/CLAUDE_INTEGRATION_GUIDE.md): Configuration instructions for Claude Desktop and Claude Chat Web remote MCP connectors.
- [Test Report](file:///d:/Fachrur%20Rizhky/Content/Warehouse-Sparepart-MCP/docs/TEST_REPORT.md): Comprehensive security, concurrency, and integrity test report.
- [Implementation Plan](file:///d:/Fachrur%20Rizhky/Content/Warehouse-Sparepart-MCP/docs/IMPLEMENTATION_PLAN.md): Technical architecture and data models.
