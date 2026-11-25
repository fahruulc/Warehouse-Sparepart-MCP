# Industrial Spare Parts Warehouse MCP Server

Model Context Protocol (MCP) server for industrial spare parts inventory management, running on Cloudflare Workers and connected to Google Sheets as a low-volume Proof of Concept (PoC) datastore.

## Technology Stack

- **Runtime:** Cloudflare Workers (V8 Isolate)
- **Language:** TypeScript (Strict Mode)
- **Protocol:** Model Context Protocol (MCP) over Streamable HTTP
- **MCP SDK:** Official `@modelcontextprotocol/sdk` (v1.32+)
- **Validation:** Zod
- **Database:** Google Sheets API v4
- **Client:** Claude Chat (Web Browser) / MCP Inspector

## Getting Started

### Prerequisites

- Node.js `v20+` or `v24+`
- npm `v10+`
- Cloudflare account and Wrangler CLI (`npm install -g wrangler` or via `npx wrangler`)

### Installation

1. Clone or navigate to the repository directory:
   ```bash
   cd Warehouse-Sparepart-MCP
   ```

2. Install dependencies:
   ```bash
   npm install
   ```

3. Configure local environment variables:
   Copy `.env.example` to `.dev.vars` (Wrangler's local secret file):
   ```bash
   cp .env.example .dev.vars
   ```
   Fill in your Google Service Account email, private key, and Google Sheets spreadsheet ID.

### Local Development

Start the local Cloudflare Worker development server:
```bash
npm run dev
```

The server will start locally at `http://localhost:8787`.

### Endpoints

- **Health Check:** `GET http://localhost:8787/health`
  Returns service status, version, and configuration state without leaking sensitive keys.
- **MCP Streamable HTTP:** `POST http://localhost:8787/mcp`
  Accepts JSON-RPC 2.0 messages from MCP-compliant AI clients such as Claude.
- **Legacy SSE Fallback:** `GET http://localhost:8787/sse`

### Testing with MCP Inspector

You can test the server with the official MCP Inspector:
```bash
npx @modelcontextprotocol/inspector http://localhost:8787/mcp
```

### TypeScript Validation & Build

Run strict type checking:
```bash
npm run typecheck
```

Run dry-run build:
```bash
npm run build
```

### Deployment to Cloudflare Workers

1. Authenticate with Cloudflare:
   ```bash
   npx wrangler login
   ```

2. Add production secrets:
   ```bash
   npx wrangler secret put GOOGLE_SERVICE_ACCOUNT_EMAIL
   npx wrangler secret put GOOGLE_PRIVATE_KEY
   npx wrangler secret put GOOGLE_SHEETS_SPREADSHEET_ID
   npx wrangler secret put MCP_AUTH_TOKEN
   ```

3. Deploy:
   ```bash
   npm run deploy
   ```

## Project Structure

```
├── docs/
│   ├── industrial_spare_parts_warehouse_database_template.xlsx
│   ├── warehouse_mcp_prd.docx
│   └── IMPLEMENTATION_PLAN.md
├── src/
│   ├── index.ts                # Cloudflare Worker fetch entry & routing
│   ├── config/
│   │   ├── env.ts              # Zod environment variable validation
│   │   └── constants.ts        # System constants & warehouse settings
│   ├── domain/
│   │   ├── types.ts            # Core domain interfaces
│   │   └── errors.ts           # Domain error classes & standard error codes
│   └── mcp/
│       ├── server.ts           # MCP Server factory & tool registry
│       └── middleware/
│           ├── auth-middleware.ts # Bearer token authentication
│           └── cors.ts         # CORS preflight & header handling
├── .env.example                # Sample environment variables
├── package.json
├── tsconfig.json
├── wrangler.jsonc              # Cloudflare Workers configuration
└── README.md
```

## Security & Operational Boundaries

- **Zero Credentials Exposed:** Secrets are managed via Worker secrets, never returned in API payloads or error messages.
- **Authoritative Calculations:** Inventory balances are calculated strictly from the append-only transaction ledger.
- **Strict Validation:** All inputs are parsed and validated via Zod schemas.
