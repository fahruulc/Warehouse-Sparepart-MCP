# Industrial Spare Parts Warehouse MCP Server — Technical Implementation Plan

**Milestone:** M1 — Project Analysis & Technical Planning  
**Role:** Senior TypeScript Engineer & MCP Server Architect  
**Date:** 2026-11-26  
**Status:** Ready for Review & Approval  

---

## 1. Project Understanding

The **Industrial Spare Parts Warehouse MCP Server** is a specialized, tool-enabled operations backend that bridges conversational AI (**Claude Chat** in the web browser) and warehouse inventory management.

### Primary Purpose & Operational Paradigm
- **Role of Claude:** An authorized conversational interface that interprets natural-language user intent, selects and invokes narrow, strongly typed MCP tools, and explains results. Claude is **not** the source of truth, must never calculate inventory balances autonomously, and has no direct access to underlying spreadsheets.
- **Role of the MCP Server (Cloudflare Worker):** The authoritative execution layer. It exposes MCP endpoints, validates inputs against strict Zod schemas, enforces warehouse business rules (e.g. non-negative stock, active item references, idempotency), and interacts with external stores.
- **Role of Google Sheets:** A transparent, human-auditable Proof of Concept (PoC) datastore. It holds master records, settings, stock opname counts, and an append-only transaction ledger (`transactions`). Derived views (such as `stock_balances`) are purely visual aids for human spreadsheet viewers and are **never** treated as the authoritative ledger by the Worker.

### Scope Boundaries
- **In Scope:** Master data lookup (items, categories, locations, suppliers), inventory queries (stock balances, low stock, warehouse summary), transaction history, inbound stock receiving (`RECEIVE`), outbound stock issuance (`ISSUE`), physical count logging (`stock_opname`), and controlled discrepancy adjustment (`ADJUST_IN` / `ADJUST_OUT`).
- **Out of Scope (v1):** Full ERP/WMS features (PO generation, invoice matching, payment), multi-warehouse routing (strictly single warehouse `WH-MAIN`), lot/serial/batch/expiry tracking (FIFO/FEFO), barcode/RFID hardware, and direct arbitrary cell/range manipulation.

---

## 2. Comprehensive Schema Inspection & PRD Cross-Analysis

Both source documents—`docs/warehouse_mcp_prd.docx` and `docs/industrial_spare_parts_warehouse_database_template.xlsx`—were rigorously inspected down to every cell, formula, and rule.

### 2.1 Complete Excel Workbook Structure (Source of Truth for Data Contracts)

The companion workbook contains 9 worksheets. Header names are strictly snake_case:

| Sheet Name | Row Count (Seed) | Col Count | Headers (Exact Physical Schema) | Purpose & Key Characteristics |
| :--- | :--- | :--- | :--- | :--- |
| `README` | 15 rows | 2 cols | Instructions & Operational Rules | Guidance notes: transactions are source of truth, SKU immutable, IDs unique, no credentials. |
| `items` | 6 rows | 13 cols | `sku`, `item_name`, `category_id`, `description`, `unit`, `min_stock`, `reorder_qty`, `unit_cost`, `preferred_supplier_id`, `default_location_id`, `is_active`, `created_at`, `updated_at` | Master catalog of spare parts. Unique Key: `sku`. Foreign keys: `category_id`, `preferred_supplier_id`, `default_location_id`. |
| `categories` | 5 rows | 4 cols | `category_id`, `category_name`, `description`, `is_active` | Classification of parts (Filter, Lubricant, Bearing, Hydraulic). Unique Key: `category_id`. |
| `locations` | 5 rows | 7 cols | `location_id`, `warehouse_code`, `zone`, `rack`, `bin`, `description`, `is_active` | Physical bin locations in `WH-MAIN`. Unique Key: `location_id`. |
| `suppliers` | 4 rows | 7 cols | `supplier_id`, `supplier_name`, `contact_name`, `email`, `phone`, `address`, `is_active` | Vendor master data. Unique Key: `supplier_id`. |
| `transactions` | 8 rows | 14 cols | `transaction_id`, `transaction_date`, `transaction_type`, `sku`, `quantity`, `unit_cost`, `supplier_id`, `reference_no`, `destination_or_department`, `location_id`, `performed_by`, `notes`, `idempotency_key`, `created_at` | Append-only transaction ledger. Types: `RECEIVE`, `ISSUE`, `ADJUST_IN`, `ADJUST_OUT`. Quantity must be > 0. Unique Keys: `transaction_id`, `idempotency_key`. |
| `stock_opname` | 3 rows | 12 cols | `opname_id`, `opname_date`, `sku`, `location_id`, `system_quantity`, `counted_quantity`, `variance`, `reason`, `status`, `counted_by`, `approved_by`, `created_at` | Physical inventory count logs. Status: `COUNTED` or `ADJUSTED`. Variance formula: `=F{row}-E{row}` (`counted - system`). |
| `stock_balances` | 9 rows | 11 cols | `sku`, `item_name`, `category_id`, `unit`, `min_stock`, `total_received`, `total_issued`, `current_stock`, `stock_status`, `default_location_id`, `last_transaction_at` | Derived read-only summary sheet populated with dynamic Excel formulas: `SUMIFS`, `MAXIFS`, `IF`. |
| `settings` | 8 rows | 3 cols | `setting_key`, `setting_value`, `description` | Runtime configuration: `warehouse_code` (`WH-MAIN`), `currency` (`IDR`), `timezone` (`Asia/Jakarta`), `negative_stock_allowed` (`false`), `default_page_size` (`20`), `max_page_size` (`100`). |

### 2.2 Inconsistencies & Divergences Identified

1. **Schema Depth (PRD Table 4 vs. Excel Template):**
   - *Observation:* PRD Table 4 presents an abbreviated list of fields (e.g. `items` lists only 7 fields; `suppliers` lists 3 fields; `transactions` lists 7 fields). However, the Excel workbook contains comprehensive production-like schemas (13, 7, and 14 fields respectively).
   - *Resolution:* Per PRD Section 6 ("Header names are API contracts; do not rename them without updating the adapter and tests"), the **Excel workbook headers are the authoritative physical contract**. The TypeScript domain and Sheets adapter must model the complete 14-column transaction and 13-column item schemas.
2. **Instruction Row in `stock_balances` Data Range:**
   - *Observation:* Row 9 of `stock_balances` contains the text: `"Add item rows by copying formulas down; Worker computes authoritative balances."` in Column A.
   - *Resolution:* The Sheets adapter parser must guard against non-data rows by validating SKU patterns (e.g., regex `^SP-\d+` or checking that `category_id` is present). It must not treat informational text rows as database entries.
3. **Variance Sign Convention in `stock_opname` vs. Adjustments:**
   - *Observation:* The Excel formula for variance is `=F{row}-E{row}` (`counted - system`). If system is 4 and count is 3, variance is `-1`. However, the transaction ledger strictly mandates positive quantities (`quantity > 0`).
   - *Resolution:* The business service must evaluate the variance sign:
     - If `variance < 0` (shortage): append transaction type `ADJUST_OUT` with quantity = `abs(variance)`.
     - If `variance > 0` (surplus): append transaction type `ADJUST_IN` with quantity = `variance`.
     - If `variance === 0`: log approval, update opname status to `ADJUSTED`, but create no ledger entry.
4. **Location-Level Inventory vs. SKU-Level Excel Formulas:**
   - *Observation:* The `stock_balances` sheet aggregates solely by `sku` using `SUMIFS(transactions!$E:$E, transactions!$D:$D, A2, ...)`, ignoring `location_id`. But in warehouse operations, issuing 5 units from `LOC-A-01` when those 5 units actually reside in `LOC-B-01` causes physical picking failures.
   - *Resolution:* The Worker domain logic must calculate both **Total SKU Balance** and **Location SKU Balance** directly from the ledger. An `issue_goods` request must validate that available stock at the specified `location_id` is sufficient.

---

## 3. Verified Technology Stack & Dependency Matrix

| Component | Selected Technology | Version / Specification | Rationale & Compatibility Verification |
| :--- | :--- | :--- | :--- |
| **Runtime Environment** | Cloudflare Workers | V8 Isolate, `compatibility_date: 2026-06-11` | Edge execution, low latency, global scale, serverless stateless lifecycle. Enables `nodejs_compat`. |
| **Language** | TypeScript | `v5.8+` (Strict Mode) | Full type safety, zero `any` policy for domain entities, strict null checks. |
| **MCP SDK** | `@modelcontextprotocol/sdk` | `^1.11.0` (or `@modelcontextprotocol/server`) | Official TypeScript MCP SDK. Implements standard JSON-RPC 2.0 protocol and tool registration. |
| **MCP Transport** | Streamable HTTP (`StreamableHTTPServerTransport`) + SSE fallback | MCP Transport Specification | Single endpoint `/mcp` over HTTP POST/GET for web-based AI clients (Claude Chat) with legacy `/sse` support for MCP Inspector. |
| **Validation Engine** | Zod | `^3.24.0` | Runtime input validation for MCP tool schemas; guarantees type coercion and error formatting. |
| **Concurrency / Mutex** | Cloudflare Durable Objects | `DurableObject` with SQLite storage | Provides a single-threaded execution actor per warehouse to serialize read-check-append cycles and eliminate race conditions. |
| **Google Sheets Auth** | Web Crypto API (`crypto.subtle`) | W3C Standard (Native Workers API) | Zero external dependencies. Creates RS256 signed JWTs from Google Service Account PEM keys in < 2ms, avoiding Node `crypto`/`jws` bundle failures. |
| **Google Sheets Client** | Native Fetch over Google Sheets REST API v4 | `https://sheets.googleapis.com/v4/spreadsheets` | Native HTTP requests with short-lived OAuth access tokens; bounded ranges (`A1:N`) to ensure p95 < 1.5s. |
| **Testing Framework** | Vitest + `@cloudflare/vitest-pool-workers` | `^3.0.0` | High-fidelity isolated unit and integration testing inside the Workers runtime environment. |

---

## 4. Proposed Directory Structure

```
warehouse-mcp/
├── .github/
│   └── workflows/
│       └── ci.yml                      # Automated linting, typecheck, and test runner
├── docs/
│   ├── industrial_spare_parts_warehouse_database_template.xlsx
│   ├── warehouse_mcp_prd.docx
│   └── IMPLEMENTATION_PLAN.md          # This architecture document
├── src/
│   ├── index.ts                        # Cloudflare Worker fetch handler & routing
│   ├── config/
│   │   ├── env.ts                      # Environment bindings & typed schema validation
│   │   └── constants.ts                # App-wide constants (warehouse code, tolerances)
│   ├── domain/
│   │   ├── types.ts                    # Pure domain models (Item, Transaction, Opname)
│   │   ├── errors.ts                   # DomainError classes & stable ERROR_CODES
│   │   ├── schemas.ts                  # Zod validation schemas for all tools
│   │   ├── services/
│   │   │   ├── inventory-service.ts    # Authoritative balance & status calculation
│   │   │   ├── transaction-service.ts  # Inbound/outbound business rules & validation
│   │   │   └── opname-service.ts       # Count verification & adjustment reconciliation
│   ├── infrastructure/
│   │   ├── auth/
│   │   │   ├── google-auth.ts          # Web Crypto RS256 JWT & Google OAuth token exchange
│   │   │   └── token-cache.ts          # In-memory / DO token cache (50 min TTL)
│   │   ├── sheets/
│   │   │   ├── sheets-client.ts        # REST wrapper for Google Sheets API v4
│   │   │   ├── sheets-repository.ts    # Typed mapping between sheets and domain models
│   │   │   └── range-builder.ts        # Dynamic range string generator
│   │   ├── coordination/
│   │   │   ├── mutation-lock.ts        # Lock interface (Durable Object & in-memory fallback)
│   │   │   └── warehouse-mutex-do.ts   # Cloudflare Durable Object single-writer implementation
│   │   └── utils/
│   │       ├── id-generator.ts         # Deterministic ID generation (TXN-YYYYMMDD-XXXX)
│   │       ├── date.ts                 # UTC ISO 8601 formatting & Asia/Jakarta timezone helpers
│   │       └── precision.ts            # Fixed-point decimal arithmetic for units (L vs PCS)
│   └── mcp/
│       ├── server.ts                   # MCP Server instantiation & lifecycle management
│       ├── middleware/
│       │   ├── auth-middleware.ts      # Claude Bearer token / Shared secret verification
│       │   └── error-middleware.ts     # Safe error formatter (sanitizing internal leaks)
│       └── tools/
│           ├── inventory-tools.ts      # search_inventory, get_stock_balance, list_low_stock_items
│           ├── transaction-tools.ts    # receive_goods, issue_goods, get_transaction_history
│           ├── opname-tools.ts         # create_stock_opname, approve_stock_adjustment
│           └── report-tools.ts         # get_warehouse_summary
├── tests/
│   ├── unit/
│   │   ├── inventory-service.test.ts   # Balance derivation & sign logic
│   │   ├── transaction-service.test.ts # Negative stock prevention, reference validation
│   │   ├── opname-service.test.ts      # Stale count detection, variance sign handling
│   │   └── google-auth.test.ts         # RS256 token generation & signature verification
│   ├── integration/
│   │   ├── sheets-repository.test.ts   # Mapping tests against seed fixtures
│   │   ├── mutation-lock.test.ts       # Race condition & lock serialization tests
│   │   └── mcp-tools.test.ts           # End-to-end tool execution via MCP client
│   └── fixtures/
│       └── seed-data.ts                # Exact mock data mirroring the Excel template
├── .env.example                        # Template for local development secrets
├── .gitignore
├── package.json
├── tsconfig.json
└── wrangler.jsonc                      # Cloudflare Workers configuration with DO bindings
```

---

## 5. System Architecture & Request Lifecycle

```
       ┌────────────────────────────────────────────────────────┐
       │               Claude Chat (Web Browser)                │
       └───────────────────────────┬────────────────────────────┘
                                   │ HTTP POST /mcp (JSON-RPC 2.0)
                                   ▼
       ┌────────────────────────────────────────────────────────┐
       │              Cloudflare Worker (Edge)                  │
       │  ┌──────────────────────────────────────────────────┐  │
       │  │ Authentication & Authorization Middleware         │  │
       │  │ (Validates Bearer Token / Origin / Secret)        │  │
       │  └────────────────────────┬─────────────────────────┘  │
       │                           ▼                            │
       │  ┌──────────────────────────────────────────────────┐  │
       │  │ MCP Server & Router (Streamable HTTP Transport)   │  │
       │  │ (Parses Tool Call, validates Schema via Zod)      │  │
       │  └────────────────────────┬─────────────────────────┘  │
       │                           ▼                            │
       │              Is Tool Read or Mutation?                 │
       │              /                       \                 │
       │       [Read Query]             [Mutation Write]        │
       │            │                          │                │
       │            │                  Acquire Lock via         │
       │            │             WarehouseMutex Durable Object │
       │            │                          │                │
       │            ▼                          ▼                │
       │  ┌──────────────────────────────────────────────────┐  │
       │  │ Domain Services (Inventory, Txn, Opname)         │  │
       │  │ - Check Idempotency Key (Return cached if match) │  │
       │  │ - Compute Authoritative Stock from Ledger        │  │
       │  │ - Verify References & Non-Negative Balance       │  │
       │  └────────────────────────┬─────────────────────────┘  │
       │                           ▼                            │
       │  ┌──────────────────────────────────────────────────┐  │
       │  │ Infrastructure: Google Sheets Adapter            │  │
       │  │ - Web Crypto RS256 Service Account JWT           │  │
       │  │ - Scoped Read / Atomic Row Append (Values API)   │  │
       │  └────────────────────────┬─────────────────────────┘  │
       │                           ▼                            │
       │  ┌──────────────────────────────────────────────────┐  │
       │  │ Release Mutex Lock (under finally block)         │  │
       │  └────────────────────────┬─────────────────────────┘  │
       │                           ▼                            │
       │  ┌──────────────────────────────────────────────────┐  │
       │  │ Structured Content Response + Text Summary        │  │
       │  └──────────────────────────────────────────────────┘  │
       └───────────────────────────┬────────────────────────────┘
                                   │
                                   ▼
       ┌────────────────────────────────────────────────────────┐
       │             Google Sheets (External Store)             │
       │  - items / categories / locations / suppliers          │
       │  - transactions (Append-only Ledger)                   │
       │  - stock_opname / stock_balances / settings            │
       └────────────────────────────────────────────────────────┘
```

---

## 6. MCP Transport & Authentication Strategy

### 6.1 Transport Architecture
- **Protocol:** Model Context Protocol (MCP) over **Streamable HTTP**.
- **Route:** `POST /mcp` (primary entry point for JSON-RPC 2.0 messages from Claude Chat).
- **Fallback Route:** `GET /sse` and `POST /messages` to ensure seamless backwards compatibility with older testing clients (such as the MCP Inspector or standard HTTP agents).
- **CORS Handling:** Strict CORS policy allowing `https://claude.ai` and localhost development origins, handling preflight `OPTIONS` requests with appropriate `Access-Control-Allow-Headers` (`Content-Type`, `Authorization`, `Mcp-Session-Id`).

### 6.2 Authentication & Security
- **Bearer Token Authorization:** Claude Custom Connectors authenticate using an `Authorization: Bearer <MCP_AUTH_KEY>` header.
- **Constant-Time Verification:** Incoming tokens are verified against the worker secret `MCP_AUTH_KEY` using `crypto.subtle.timingSafeEqual` to prevent timing attacks.
- **Sensitive Tool Segregation:** The `approve_stock_adjustment` tool represents a sensitive administrative action. It enforces two-step defense:
  1. Mandatory parameter `confirmation: true`.
  2. Validation of an optional `admin_override_key` or configured supervisor role if multi-role authentication is enabled.

---

## 7. Google Sheets Integration Strategy

### 7.1 Zero-Dependency RS256 JWT Authentication
Cloudflare Workers isolates cannot run native Node.js C++ bindings. Rather than forcing bloated polyfills or unmaintained overrides, we use the W3C **Web Crypto API** (`crypto.subtle`):
1. **Key Import:** Parse the service account PEM private key, strip headers/newlines, and import via `crypto.subtle.importKey('pkcs8', derBuffer, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign'])`.
2. **Assertion Signing:** Construct standard JWT header (`{"alg":"RS256","typ":"JWT"}`) and payload (`iss: client_email`, `scope: "https://www.googleapis.com/auth/spreadsheets"`, `aud: "https://oauth2.googleapis.com/token"`, `exp: now + 3600`).
3. **Token Exchange:** Post the signed JWT assertion to Google OAuth2 token endpoint.
4. **Token Caching:** Cache the returned `access_token` in worker memory with a 50-minute TTL (Google tokens expire in 60 minutes), reducing external auth latency to 0ms for 99% of requests.

### 7.2 API Operations & Range Mapping
To avoid rate limits (Google quota: 300 requests/min) and maintain interactive speeds (< 2s):
- **Batch Reads:** Master data (`items`, `locations`, `suppliers`, `categories`) is fetched in a single `spreadsheets.values.batchGet` call.
- **Targeted Ledger Reads:** `transactions` are read using bounded ranges (e.g. `transactions!A1:N` or filtered by row index if large).
- **Atomic Appends:** Mutations (`receive_goods`, `issue_goods`) execute via `spreadsheets.values.append` with `valueInputOption: "USER_ENTERED"` and `insertDataOption: "INSERT_ROWS"`. This ensures atomic row addition at the true bottom of the sheet without overwriting existing data.
- **Field Name Transformation:** Bidirectional mapping between TypeScript `camelCase` and Google Sheets `snake_case` headers.

---

## 8. Inventory Consistency, Concurrency & Idempotency Strategy

Google Sheets is an asynchronous document store, **not an ACID transactional database**. Without application-level controls, concurrent requests to `issue_goods` would cause a classic race condition (Time of Check to Time of Use - TOCTOU), resulting in negative stock.

### 8.1 Single-Writer Mutex via Cloudflare Durable Objects
We eliminate concurrency conflicts using a single-writer coordinator:
- **Durable Object Actor (`WarehouseMutexDO`):** Cloudflare Durable Objects are guaranteed single-threaded actors globally routed to a single logical instance via `idFromName(warehouseCode)`.
- **Mutex Implementation:**
  ```typescript
  // Conceptual flow inside MutationLock
  const stub = env.WAREHOUSE_MUTEX.get(env.WAREHOUSE_MUTEX.idFromName("WH-MAIN"));
  const lockAcquired = await stub.acquire(clientId, 10000); // 10s TTL
  if (!lockAcquired) {
    throw new DomainError(ERROR_CODES.LOCK_UNAVAILABLE, "Another warehouse transaction is in progress. Please retry.");
  }
  try {
    // 1. Authoritative stock computation from ledger
    // 2. Business rule evaluation (prevent negative balance)
    // 3. Append row to transactions sheet
  } finally {
    await stub.release(clientId);
  }
  ```
- **Failsafe Alarms:** The Durable Object registers a Cloudflare Alarm at `Date.now() + 10000`. If a worker terminates abnormally, the lock automatically clears, preventing permanent deadlocks.
- **Fallback Mode:** For local development or environments without DO enabled, an in-memory isolate mutex is provided with an explicit warning logged.

### 8.2 Authoritative Ledger-Derived Balances
- **Rule:** The `stock_balances` sheet is **never** used to evaluate write decisions.
- **Formula:** Authoritative stock is computed dynamically from `transactions`:
  $$\text{Stock}_{\text{SKU, LOC}} = \sum (\text{RECEIVE} + \text{ADJUST\_IN}) - \sum (\text{ISSUE} + \text{ADJUST\_OUT})$$
- Both total SKU stock and location-specific stock are verified. An issuance is rejected if:
  $$\text{Available}_{\text{SKU, LOC}} - \text{Requested Quantity} < 0$$

### 8.3 Strict Idempotency Handling
Every mutation requires a client-supplied `idempotency_key` (UUID or unique client identifier):
1. Under the mutex lock, the repository queries recent `transactions` rows for the provided `idempotency_key`.
2. **Exact Replay:** If the key exists and the payload (SKU, quantity, type, location) matches, the server returns the previously recorded transaction result immediately with `status: "EXISTING_TRANSACTION"`. No new row is appended.
3. **Conflict:** If the key exists but the payload differs, the request is rejected with `ERROR_CODES.IDEMPOTENCY_CONFLICT`.

---

## 9. Security, Safety & Governance

1. **Zero Credential Exposure:** Google Service Account JSON keys and MCP auth secrets are stored exclusively in Cloudflare Worker Secrets (`wrangler secret put`). Never commit keys, and never print raw credentials in logs or error messages.
2. **Least Privilege Google Scope:** Restricted strictly to `https://www.googleapis.com/auth/spreadsheets`, scoped exclusively to the single designated `SPREADSHEET_ID`.
3. **No Arbitrary Execution:** No generic SQL, cell evaluation, or arbitrary range manipulation tools are exposed to Claude.
4. **Sanitized Error Payloads:** Internal Google API error stacks and network failure traces are caught by error middleware and replaced with structured, user-safe domain errors (`SHEETS_API_ERROR`, `ITEM_NOT_FOUND`).
5. **Rate & Size Limits:** Request payloads are capped at 100 KB, and pagination sizes are bounded between 1 and 100 items per response.

---

## 10. Testing Strategy

Testing follows a three-tiered pyramid:

### 10.1 Unit Tests (Vitest)
- **Domain Business Rules:**
  - Verify `calculateCurrentStock` with all 4 transaction types.
  - Verify rejection of negative stock for `issue_goods`.
  - Verify decimal precision handling for liters (`L`) vs discrete parts (`PCS`).
  - Verify variance calculation and sign translation for stock opname.
- **Schema Validation:** Test Zod schemas against valid, malformed, negative, and excessive inputs.
- **Web Crypto Auth:** Unit test RS256 JWT generation against known test vectors.

### 10.2 Integration Tests (Mocked Google Sheets)
- **Repository Mapping:** Ingest mock responses mirroring the seed workbook and verify domain model mapping.
- **Idempotency Lifecycle:** Simulate duplicate submissions, conflicting submissions, and lock contention.
- **Error Formatting:** Verify that network disconnects produce clean `SHEETS_API_ERROR` codes without stack leaks.

### 10.3 End-to-End Acceptance Tests (PRD Table 7 Matrix)
- Verify `search_inventory` returns SP-001 with correct metadata.
- Verify `get_stock_balance` on seed data returns exactly 10 PCS for SP-001.
- Verify `issue_goods` for 11 units of SP-001 is rejected with `INSUFFICIENT_STOCK`.
- Verify `receive_goods` for 5 units with key `K1` updates balance to 15, and repeating with key `K1` does not double-count.
- Verify `list_low_stock_items` correctly flags SP-003 and SP-004.
- Verify `create_stock_opname` logs count without mutating stock until approved.
- Verify stale count detection rejects adjustments if stock changed between count and approval.

---

## 11. Implementation Milestones

```
┌────────────────────────────────────────────────────────────────────────┐
│ M0: Workbook & Cloudflare Environment Setup                            │
│ Upload Excel template to Google Sheets; configure Service Account,    │
│ Cloudflare secrets (GOOGLE_SERVICE_ACCOUNT, SPREADSHEET_ID, AUTH_KEY). │
└───────────────────────────────────┬────────────────────────────────────┘
                                    │
                                    ▼
┌────────────────────────────────────────────────────────────────────────┐
│ M1: Core Foundation & Infrastructure (CURRENT MILESTONE)               │
│ Technical Plan (this document), TypeScript configuration,             │
│ Web Crypto Google Auth, Sheets Client, MCP Streamable HTTP transport. │
└───────────────────────────────────┬────────────────────────────────────┘
                                    │
                                    ▼
┌────────────────────────────────────────────────────────────────────────┐
│ M2: Read-Only Query Tools                                              │
│ Implement search_inventory, get_stock_balance, list_low_stock_items,   │
│ get_transaction_history, and get_warehouse_summary.                   │
└───────────────────────────────────┬────────────────────────────────────┘
                                    │
                                    ▼
┌────────────────────────────────────────────────────────────────────────┐
│ M3: Transactional Write Tools & Mutex Locking                          │
│ Implement Durable Object Mutex, receive_goods, issue_goods,           │
│ idempotency engine, and negative-stock prevention.                    │
└───────────────────────────────────┬────────────────────────────────────┘
                                    │
                                    ▼
┌────────────────────────────────────────────────────────────────────────┐
│ M4: Physical Count & Stock Opname Reconciliation                      │
│ Implement create_stock_opname and approve_stock_adjustment             │
│ with stale-count detection and audit trails.                           │
└───────────────────────────────────┬────────────────────────────────────┘
                                    │
                                    ▼
┌────────────────────────────────────────────────────────────────────────┐
│ M5: Production Deployment & Claude Integration Verification            │
│ Deploy to Cloudflare Workers, connect to Claude Chat Custom Connector, │
│ execute all natural-language test scenarios, verify audit logs.        │
└────────────────────────────────────────────────────────────────────────┘
```

---

## 12. Technical Risks, Trade-offs & Unresolved Decisions

| Risk / Decision Point | Impact | Proposed Strategy & Architect Recommendation |
| :--- | :--- | :--- |
| **1. Google Sheets Concurrency & Quotas** | Google Sheets is rate-limited (300 req/min) and lacks row locks. | **Recommendation:** Enforce single-writer serialization via Cloudflare Durable Objects. Implement token and master data caching. Treat Sheets as a PoC tier; provide a clear migration interface to Cloudflare D1 or Postgres for production. |
| **2. Durable Objects Availability** | Free Cloudflare accounts historically had limited DO access. | **Recommendation:** Implement a pluggable `IMutationLock` interface. Primary implementation uses Durable Objects with SQLite storage; development fallback uses an in-isolate promise mutex with explicit concurrency disclaimers. |
| **3. Location-Level vs. Global SKU Stock** | An item may exist across multiple bins; issuing from the wrong bin causes physical inventory errors. | **Recommendation:** Calculate and enforce stock availability at **both** the specific `location_id` and the overall warehouse level. If `location_id` is omitted in read queries, return aggregate plus location breakdown. |
| **4. Decimal Precision Policy** | Units like `L` (Liters) require fractional quantities, whereas `PCS` (Pieces) must be whole integers. | **Recommendation:** Enforce validation rules based on unit: `PCS` requires integer validation (`z.number().int()`), while `L` allows up to 3 decimal places (`Math.round(q * 1000) / 1000`). |
| **5. Stale Opname Race Condition (BR-10)** | Stock movements occurring between physical count and supervisor approval could result in inaccurate adjustments. | **Recommendation:** When `approve_stock_adjustment` is invoked, verify whether any transactions were recorded for that SKU after `opname_date`. If detected, reject with `STALE_STOCK_COUNT` and require re-verification. |
| **6. Claude Browser Connector Transport** | Web clients cannot run local `stdio` subprocesses. | **Recommendation:** Standardize on MCP Streamable HTTP (`/mcp`) with bearer token authentication. Verify CORS headers for `https://claude.ai`. |

---
*End of Technical Implementation Plan. Awaiting user approval before proceeding to implementation.*
