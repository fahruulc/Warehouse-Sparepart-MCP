# Cloudflare Workers Deployment Guide

This document outlines the complete process for deploying, configuring, verifying, and maintaining the **Industrial Spare Parts Warehouse MCP Server** on Cloudflare Workers.

---

## 1. Architecture & Prerequisites

The server runs on the **Cloudflare Workers** edge compute platform using **Durable Objects** for cross-instance mutation locking and single-writer concurrency coordination.

### System Prerequisites
- **Node.js**: `v20.x` or `v24.x` (LTS recommended)
- **Package Manager**: `npm` `v10+`
- **Cloudflare Account**: Active Cloudflare account with Workers and Durable Objects enabled
- **Wrangler CLI**: `v4.168.0+` (`wrangler` installed locally or invoked via `npx wrangler`)
- **Google Cloud Service Account**:
  - Google Sheets API v4 enabled in Google Cloud Console
  - Service Account credentials with a generated JSON private key
  - Target Google Spreadsheet shared directly with the Service Account email (`Editor` role)

---

## 2. Pre-Deployment Checklist

Before deploying to production, execute the following validation steps locally:

1. **Verify Git Hygiene**:
   Ensure no `.env`, `.dev.vars`, or JSON credentials files are tracked by Git:
   ```bash
   git status
   ```
2. **Execute Strict TypeScript Typechecking**:
   ```bash
   npm run typecheck
   ```
3. **Run the Full Test Suite**:
   ```bash
   npm test
   ```
   All 76 unit, integration, security, and concurrency tests must pass.
4. **Inspect Cloudflare Authentication**:
   ```bash
   npx wrangler whoami
   ```
   Ensure you are logged into the expected Cloudflare account.

---

## 3. Secret & Environment Configuration

The server strictly segregates non-sensitive configurations (`wrangler.jsonc`) from encrypted credentials (Cloudflare Secrets).

### Non-Sensitive Variables (`wrangler.jsonc`)
```jsonc
{
  "name": "warehouse-sparepart-mcp",
  "main": "src/index.ts",
  "compatibility_date": "2026-06-11",
  "compatibility_flags": ["nodejs_compat"],
  "durable_objects": {
    "bindings": [
      {
        "name": "WAREHOUSE_MUTEX",
        "class_name": "WarehouseMutexDO"
      }
    ]
  },
  "migrations": [
    {
      "tag": "v1",
      "new_sqlite_classes": ["WarehouseMutexDO"]
    }
  ],
  "observability": {
    "enabled": true
  }
}
```

### Encrypted Secrets Provisioning

Set the four production secrets via Wrangler. The server accepts canonical names or convenient aliases:

| Secret Name | Accepted Alias | Description | Example / Notes |
| :--- | :--- | :--- | :--- |
| `GOOGLE_CLIENT_EMAIL` | `GOOGLE_SERVICE_ACCOUNT_EMAIL` | Service Account email address | `warehouse-sa@project-id.iam.gserviceaccount.com` |
| `GOOGLE_PRIVATE_KEY` | - | RSA Private Key (PEM format) | `-----BEGIN RSA PRIVATE KEY-----\nMIIE...` |
| `GOOGLE_SHEET_ID` | `GOOGLE_SHEETS_SPREADSHEET_ID` | ID from Google Spreadsheet URL | `1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms` |
| `MCP_API_TOKEN` | `MCP_AUTH_TOKEN` | High-entropy Bearer token | Minimum 32-character random string |

Upload each secret securely:
```bash
npx wrangler secret put GOOGLE_CLIENT_EMAIL
npx wrangler secret put GOOGLE_PRIVATE_KEY
npx wrangler secret put GOOGLE_SHEET_ID
npx wrangler secret put MCP_API_TOKEN
```

Verify secrets are attached (values remain hidden):
```bash
npx wrangler secret list
```

---

## 4. Production Deployment

Deploy the worker and apply SQLite migrations for the Durable Object mutex:
```bash
npx wrangler deploy
```

Upon successful deployment, Wrangler provides the live public URL:
```text
Uploaded warehouse-sparepart-mcp (7.61 sec)
Deployed warehouse-sparepart-mcp triggers
  https://warehouse-sparepart-mcp.<your-subdomain>.workers.dev
Current Version ID: <deployment-version-id>
```

---

## 5. Post-Deployment Verification

### 5.1 Automated Live Verification Script
Run the built-in end-to-end verification script against the deployed endpoint:
```bash
npx tsx scripts/verify-deployment.ts
```

This script verifies 11 critical capabilities:
1. Public Health Check (`GET /health`)
2. Unauthenticated request rejection (`401 Unauthorized`)
3. Invalid Bearer token rejection (`401 Unauthorized`)
4. MCP Protocol Handshake (`initialize`)
5. MCP Tool Discovery (`tools/list` returns all 10 tools)
6. Warehouse summary report tool (`get_warehouse_summary`)
7. Inventory search tool (`search_inventory`)
8. Stock balance inspection (`get_stock_balance`)
9. Inbound stock receiving (`receive_goods`)
10. Idempotent request replay caching (`receive_goods` duplicate)
11. Outbound stock issuing (`issue_goods` restoring stock level)

### 5.2 Manual Health Check Inspection
Inspect the public health endpoint:
```bash
curl -X GET "https://warehouse-sparepart-mcp.<your-subdomain>.workers.dev/health"
```

Expected Response:
```json
{
  "status": "healthy",
  "server": "industrial-spare-parts-warehouse-mcp",
  "version": "1.0.0",
  "warehouse": "WH-MAIN",
  "timestamp": "2026-11-26T03:19:24.000Z",
  "environment": "production",
  "configuration": {
    "sheetsConfigured": true,
    "authProtected": true,
    "durableObjectBound": true
  }
}
```

---

## 6. Monitoring, Observability & Rollback

### Live Request Tailing
Stream live invocation logs and errors directly in your terminal:
```bash
npx wrangler tail
```

### Rollback Procedure
If a production issue arises, rollback instantly to a previous stable deployment without rebuilding:
1. List recent deployments:
   ```bash
   npx wrangler deployments list
   ```
2. Rollback to the previous deployment version:
   ```bash
   npx wrangler rollback [DEPLOYMENT_ID]
   ```
