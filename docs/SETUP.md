# Industrial Spare Parts Warehouse MCP

## Setup & Deployment Guide

Dokumentasi ini menjelaskan langkah-langkah instalasi, konfigurasi, deployment, pengujian, dan integrasi **Industrial Spare Parts Warehouse MCP** dengan Claude Chat.

Panduan dimulai dari konfigurasi Google Cloud Console, pembuatan Service Account, persiapan Google Spreadsheet, konfigurasi Cloudflare Workers, hingga koneksi Remote MCP ke Claude Chat.

> **Catatan:** Dokumen ini ditujukan untuk kebutuhan Proof of Concept (PoC). Seluruh contoh SKU, nama perusahaan, email, Spreadsheet ID, dan token di dalam dokumentasi ini merupakan data dummy. Ganti dengan data aktual milik Anda.

---

## Table of Contents

1. [Architecture Overview](#1-architecture-overview)
2. [Prerequisites](#2-prerequisites)
3. [Google Cloud Console Setup](#3-google-cloud-console-setup)
4. [Google Spreadsheet Setup](#4-google-spreadsheet-setup)
5. [Project Installation](#5-project-installation)
6. [Environment Configuration](#6-environment-configuration)
7. [Cloudflare Workers Deployment](#7-cloudflare-workers-deployment)
8. [MCP Endpoint Configuration](#8-mcp-endpoint-configuration)
9. [Testing MCP Server](#9-testing-mcp-server)
10. [Claude Chat Integration](#10-claude-chat-integration)
11. [MCP Tools Testing](#11-mcp-tools-testing)
12. [Troubleshooting](#12-troubleshooting)
13. [Security Best Practices](#13-security-best-practices)
14. [Final Checklist](#14-final-checklist)
15. [Official References](#15-official-references)

---

# 1. Architecture Overview

Industrial Spare Parts Warehouse MCP merupakan sistem inventory warehouse berbasis Model Context Protocol (MCP).

Sistem ini memungkinkan pengguna berinteraksi dengan data inventory melalui AI assistant seperti Claude Chat.

### 1.1 System Architecture

```text
                 USER
                   |
                   v
              Claude Chat
                   |
                   | MCP Protocol
                   | HTTPS
                   v
       Cloudflare Workers (Remote MCP)
                   |
                   | Authentication
                   | Business Logic
                   | Data Validation
                   v
             Google Sheets API
                   |
                   v
           Google Spreadsheet
             (Inventory Data)
```

### 1.2 Technology Stack

| Technology                 | Function                              |
| -------------------------- | ------------------------------------- |
| TypeScript                 | Main programming language             |
| Cloudflare Workers         | Serverless hosting                    |
| Model Context Protocol SDK | MCP server implementation             |
| Zod                        | Input validation                      |
| Google Sheets API          | Spreadsheet integration               |
| Google Service Account     | Application authentication            |
| Wrangler CLI               | Cloudflare development and deployment |
| Claude Chat                | MCP client                            |

### 1.3 How It Works

1. Pengguna memberikan instruksi melalui Claude Chat.
2. Claude mengirimkan request melalui MCP protocol.
3. Cloudflare Worker menerima request pada endpoint MCP.
4. Worker memvalidasi autentikasi menggunakan MCP API Token.
5. Business logic memproses request.
6. Worker mengakses Google Spreadsheet melalui Google Sheets API.
7. Hasil pemrosesan dikembalikan kepada Claude Chat.

### 1.4 Important Design Considerations

Google Sheets digunakan sebagai datastore untuk kebutuhan PoC dan volume transaksi rendah.

Untuk sistem inventory dengan kebutuhan transaksi tinggi, concurrency besar, atau kebutuhan konsistensi data yang ketat, pertimbangkan menggunakan database transaksional seperti PostgreSQL.

---

# 2. Prerequisites

Pastikan seluruh kebutuhan berikut sudah tersedia sebelum memulai setup.

### 2.1 Required Accounts

- Google Account
- Google Cloud Console
- Cloudflare Account
- Claude Account

### 2.2 Required Software

| Software    | Purpose                                |
| ----------- | -------------------------------------- |
| Node.js     | JavaScript runtime                     |
| npm         | Package manager                        |
| Git         | Version control                        |
| Git Bash    | Terminal (Windows)                     |
| Code Editor | Visual Studio Code atau editor lainnya |

Verifikasi instalasi:

```bash
node --version
npm --version
git --version
```

### 2.3 Project Directory

Contoh lokasi project pada Windows:

```text
D:/Fachrur Rizhky/Content/Warehouse-Sparepart-MCP
```

Masuk ke direktori project menggunakan Git Bash:

```bash
cd "/d/Fachrur Rizhky/Content/Warehouse-Sparepart-MCP"
```

Pastikan terminal berada pada root project sebelum menjalankan perintah berikutnya.

---

# 3. Google Cloud Console Setup

Google Cloud Console digunakan untuk membuat Service Account dan mengaktifkan Google Sheets API.

Service Account berfungsi sebagai identitas aplikasi yang digunakan Cloudflare Worker untuk mengakses Google Spreadsheet.

## 3.1 Create Google Cloud Project

1. Buka [Google Cloud Console](https://console.cloud.google.com/).
2. Login menggunakan Google Account.
3. Klik pemilih project pada bagian atas halaman.
4. Pilih **New Project**.
5. Masukkan informasi project.

Contoh:

| Field        | Example                      |
| ------------ | ---------------------------- |
| Project Name | warehouse-sparepart-mcp      |
| Project ID   | warehouse-sparepart-mcp-demo |

6. Klik **Create**.
7. Pastikan project yang baru dibuat sudah dipilih.

Project ID dapat berbeda dari contoh karena Google menentukan ketersediaannya secara otomatis.

## 3.2 Enable Google Sheets API

Google Sheets API harus diaktifkan agar aplikasi dapat membaca dan menulis data spreadsheet.

1. Buka [Google Sheets API](https://console.cloud.google.com/marketplace/product/google/sheets.googleapis.com).
2. Pastikan project yang dipilih sudah benar.
3. Klik **Enable**.
4. Tunggu hingga proses aktivasi selesai.

Jika API sudah aktif sebelumnya, halaman akan menampilkan status bahwa API telah diaktifkan.

**Troubleshooting:**

Jika aplikasi mendapatkan error bahwa Google Sheets API belum digunakan atau dinonaktifkan:

1. Periksa project yang sedang dipilih.
2. Pastikan Google Sheets API sudah berstatus Enabled.
3. Tunggu beberapa saat setelah aktivasi.
4. Jalankan kembali request dari MCP server.

## 3.3 Create Service Account

Service Account digunakan sebagai identitas aplikasi, bukan akun Google pribadi.

Langkah-langkah:

1. Buka [Google Cloud Service Accounts](https://console.cloud.google.com/iam-admin/serviceaccounts).
2. Pastikan project yang dipilih benar.
3. Klik **Create Service Account**.
4. Masukkan informasi berikut.

Contoh:

```text
Service account name:
warehouse-mcp-service

Service account ID:
warehouse-mcp-service

Description:
Service account for Industrial Spare Parts Warehouse MCP
```

5. Klik **Create and Continue**.
6. Pada bagian Grant this service account access to project, untuk skenario akses spreadsheet melalui sharing langsung, biasanya tidak perlu menambahkan role project-level.
7. Klik **Done**.

Tidak perlu memberikan role Owner hanya agar aplikasi dapat mengakses satu spreadsheet.

### 3.3.1 Get Service Account Email

Setelah Service Account dibuat:

1. Buka daftar Service Accounts.
2. Pilih Service Account yang baru dibuat.
3. Salin email Service Account.

Contoh dummy:

```text
warehouse-mcp-service@warehouse-sparepart-mcp-demo.iam.gserviceaccount.com
```

Email ini akan digunakan ketika membagikan Google Spreadsheet.

## 3.4 Generate Service Account JSON Key

Service Account membutuhkan private key agar aplikasi dapat melakukan autentikasi ke Google API.

Langkah-langkah:

1. Buka Service Account.
2. Pilih tab **Keys**.
3. Klik **Add Key**.
4. Pilih **Create new key**.
5. Pilih format **JSON**.
6. Klik **Create**.
7. File JSON akan otomatis diunduh.

Contoh struktur JSON:

```json
{
  "type": "service_account",
  "project_id": "warehouse-sparepart-mcp-demo",
  "private_key_id": "DUMMY_PRIVATE_KEY_ID",
  "private_key": "-----BEGIN PRIVATE KEY-----\nDUMMY_PRIVATE_KEY\n-----END PRIVATE KEY-----\n",
  "client_email": "warehouse-mcp-service@warehouse-sparepart-mcp-demo.iam.gserviceaccount.com",
  "client_id": "DUMMY_CLIENT_ID",
  "token_uri": "https://oauth2.googleapis.com/token"
}
```

Nilai di atas hanya ilustrasi. Gunakan JSON yang diunduh dari Google Cloud.

### Important Security Notes

File JSON Service Account berisi private key.

Jangan:

- Mengunggah JSON ke repository GitHub.
- Mengirimkan JSON melalui chat.
- Menyimpan private key langsung di source code.
- Menyimpan private key di `wrangler.jsonc`.
- Membagikan private key kepada pihak lain.

Simpan file tersebut di lokasi aman dan gunakan untuk mengambil nilai konfigurasi yang diperlukan.

Jika private key terlanjur bocor, revoke key tersebut dan buat key baru.

---

# 4. Google Spreadsheet Setup

Google Spreadsheet digunakan sebagai datastore inventory.

Untuk PoC ini, spreadsheet berasal dari template Excel yang kemudian dikonversi menjadi Google Sheets.

## 4.1 Upload Excel Template to Google Drive

1. Buka [Google Drive](https://drive.google.com/).
2. Klik **New**.
3. Pilih **File upload**.
4. Pilih template Excel inventory.
5. Tunggu hingga upload selesai.

## 4.2 Convert Excel to Google Sheets

1. Buka file Excel yang telah di-upload.
2. Pilih **Open with Google Sheets**.
3. Setelah file terbuka, pilih **File**.
4. Pilih **Save as Google Sheets**.
5. Google Drive akan membuat file Google Spreadsheet baru.

Gunakan file Google Sheets hasil konversi sebagai datastore aplikasi.

## 4.3 Get Google Spreadsheet ID

Buka spreadsheet dan perhatikan URL pada browser.

Contoh:

```text
https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789abcd/edit#gid=0
```

Spreadsheet ID adalah bagian di antara `/d/` dan `/edit`.

Contoh:

```text
1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789abcd
```

Simpan nilai tersebut. ID ini akan digunakan sebagai `GOOGLE_SHEET_ID`.

Jangan memasukkan seluruh URL spreadsheet jika aplikasi hanya membutuhkan Spreadsheet ID.

## 4.4 Share Spreadsheet with Service Account

Tahap ini sangat penting.

Google Sheets API yang sudah aktif tidak otomatis memberikan akses kepada Service Account.

Spreadsheet harus dibagikan secara eksplisit.

Langkah-langkah:

1. Buka Google Spreadsheet.
2. Klik tombol **Share**.
3. Masukkan email Service Account yang sudah dibuat.

Contoh:

```text
warehouse-mcp-service@warehouse-sparepart-mcp-demo.iam.gserviceaccount.com
```

4. Ubah permission menjadi **Editor**.
5. Klik **Send** atau **Share**.

Gunakan Editor karena aplikasi membutuhkan akses baca dan tulis untuk transaksi inventory.

## 4.5 Spreadsheet Structure

Template database inventory menggunakan beberapa worksheet.

| Worksheet      | Description                |
| -------------- | -------------------------- |
| README         | Dokumentasi database       |
| items          | Master data barang         |
| categories     | Kategori barang            |
| locations      | Lokasi penyimpanan         |
| suppliers      | Data supplier              |
| transactions   | Ledger transaksi inventory |
| stock_opname   | Data stock opname          |
| stock_balances | Ringkasan saldo inventory  |
| settings       | Konfigurasi sistem         |

**Penting:** Nama worksheet dan header kolom harus sesuai dengan mapping yang digunakan source code aplikasi. Jangan mengganti nama worksheet atau header tanpa memperbarui kode.

## 4.6 Dummy Inventory Data

Berikut contoh data dummy untuk pengujian.

### Sheet: items

| SKU    | Name               | Category  | Unit  | Minimum Stock | Active |
| ------ | ------------------ | --------- | ----- | ------------: | ------ |
| SP-001 | Hydraulic Filter   | Filter    | pcs   |             5 | TRUE   |
| SP-002 | Engine Oil 15W-40  | Lubricant | liter |            20 | TRUE   |
| SP-003 | Bearing 6205       | Bearing   | pcs   |            10 | TRUE   |
| SP-004 | Hydraulic Hose     | Hydraulic | pcs   |             3 | TRUE   |
| SP-005 | Air Filter Element | Filter    | pcs   |             5 | TRUE   |

### Sheet: locations

| Location ID | Location Name  |
| ----------- | -------------- |
| WH-A        | Main Warehouse |
| WH-B        | Workshop Store |

### Sheet: suppliers

| Supplier ID | Supplier Name         |
| ----------- | --------------------- |
| SUP-001     | PT Contoh Suku Cadang |
| SUP-002     | PT Supplier Dummy     |

### Sheet: transactions

Contoh transaksi awal:

| Transaction ID | Date       | SKU    | Location | Type | Quantity | Reference    |
| -------------- | ---------- | ------ | -------- | ---- | -------: | ------------ |
| TRX-0001       | 2026-11-01 | SP-001 | WH-A     | IN   |       20 | PO-DUMMY-001 |
| TRX-0002       | 2026-11-03 | SP-001 | WH-A     | OUT  |        3 | WO-DUMMY-001 |
| TRX-0003       | 2026-11-04 | SP-002 | WH-A     | IN   |       50 | PO-DUMMY-002 |
| TRX-0004       | 2026-11-05 | SP-003 | WH-B     | IN   |       15 | PO-DUMMY-003 |

### Expected Stock Balance

Berdasarkan transaksi di atas:

| SKU    | Location | Stock | Unit  |
| ------ | -------- | ----: | ----- |
| SP-001 | WH-A     |    17 | pcs   |
| SP-002 | WH-A     |    50 | liter |
| SP-003 | WH-B     |    15 | pcs   |

Perhitungan:

```text
Stock Balance = Total IN - Total OUT
```

Contoh SP-001:

```text
20 - 3 = 17 pcs
```

### Inventory Data Principle

Dalam desain ledger, worksheet `transactions` menjadi sumber kebenaran transaksi.

Saldo inventory dihitung berdasarkan transaksi yang tercatat.

Prinsip penting:

- Jangan mengubah saldo hasil perhitungan secara manual.
- Setiap transaksi harus memiliki identitas yang unik.
- Stok tidak boleh menjadi negatif.
- Perhitungan saldo perlu memperhatikan SKU dan lokasi.
- Satuan berbeda tidak boleh dijumlahkan menjadi satu total kuantitas.
- Stock opname tidak langsung mengubah saldo sebelum penyesuaian disetujui.

---

# 5. Project Installation

Pastikan terminal berada di root project.

## 5.1 Install Dependencies

```bash
npm install
```

## 5.2 Check Wrangler Version

```bash
npx wrangler --version
```

Pada setup yang digunakan dalam dokumentasi ini:

```text
wrangler 4.168.0
```

Versi tersebut merupakan versi yang berhasil digunakan saat proses deployment. Versi terbaru dapat berbeda.

## 5.3 Check Installed Dependencies

```bash
npm ls wrangler @cloudflare/workers-types
```

Contoh dependency:

```text
wrangler@4.168.0
@cloudflare/workers-types@5.20261125.1
```

## 5.4 Wrangler Dependency Conflict

Pada proses upgrade Wrangler, sempat ditemukan konflik peer dependency.

Contoh:

```text
ERESOLVE unable to resolve dependency tree
```

Salah satu penyebabnya adalah versi `@cloudflare/workers-types` yang tidak kompatibel dengan Wrangler versi terbaru.

Solusi yang berhasil digunakan pada setup ini:

```bash
npm install -D @cloudflare/workers-types@^5 wrangler@^4
```

Setelah instalasi selesai, jalankan:

```bash
npx wrangler --version
npm ls wrangler @cloudflare/workers-types
```

## 5.5 TypeScript Check

Pastikan tidak ada TypeScript error:

```bash
npx tsc --noEmit
```

Jika tidak ada output, proses TypeScript check berhasil.

## 5.6 Available NPM Scripts

Pada project ini tersedia beberapa script:

| Command             | Description                                   |
| ------------------- | --------------------------------------------- |
| `npm run dev`       | Menjalankan local development                 |
| `npm run deploy`    | Deploy Cloudflare Worker                      |
| `npm run build`     | Build validation menggunakan Wrangler dry-run |
| `npm run typecheck` | TypeScript validation                         |
| `npm test`          | Menjalankan unit test                         |

Jalankan pemeriksaan:

```bash
npm run typecheck
npm test
```

---

# 6. Environment Configuration

Aplikasi membutuhkan empat environment variables utama.

| Variable              | Description                           | Sensitivity                      |
| --------------------- | ------------------------------------- | -------------------------------- |
| `GOOGLE_CLIENT_EMAIL` | Service Account email                 | Non-secret credential identifier |
| `GOOGLE_PRIVATE_KEY`  | Service Account private key           | Sensitive                        |
| `GOOGLE_SHEET_ID`     | Google Spreadsheet ID                 | Configuration identifier         |
| `MCP_API_TOKEN`       | Authentication token untuk MCP client | Sensitive                        |

Pada setup ini, keempat variabel disimpan sebagai Secrets untuk konsistensi konfigurasi.

## 6.1 Local Environment: .dev.vars

Untuk local development, Cloudflare Wrangler mendukung file `.dev.vars`.

Buat file:

```text
.dev.vars
```

Letakkan di root project.

Contoh:

```dotenv
GOOGLE_CLIENT_EMAIL="warehouse-mcp-service@warehouse-sparepart-mcp-demo.iam.gserviceaccount.com"
GOOGLE_PRIVATE_KEY="-----BEGIN PRIVATE KEY-----\nDUMMY_PRIVATE_KEY\n-----END PRIVATE KEY-----\n"
GOOGLE_SHEET_ID="1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789abcd"
MCP_API_TOKEN="DUMMY_64_CHARACTER_HEX_TOKEN"
```

Ganti seluruh nilai dummy dengan nilai aktual.

### 6.1.1 Private Key Newline Handling

Private key dari JSON Service Account memiliki format multiline.

Ketika disimpan sebagai string dengan karakter `\n`, aplikasi perlu memastikan newline diproses dengan benar.

Contoh penanganan di TypeScript:

```typescript
const privateKey = env.GOOGLE_PRIVATE_KEY.replace(/\\n/g, "\n");
```

Sesuaikan dengan cara private key disimpan dan dibaca oleh aplikasi. Jangan melakukan transformasi berulang jika nilainya sudah berupa newline aktual.

## 6.2 Add .dev.vars to .gitignore

Pastikan file secret tidak masuk repository.

Tambahkan ke `.gitignore`:

```gitignore
.dev.vars
.env
.env.*
!.env.example
```

Periksa status Git:

```bash
git status --short
```

Pastikan `.dev.vars` tidak muncul sebagai file yang akan di-commit.

## 6.3 Environment Binding in TypeScript

Worker mengakses konfigurasi melalui environment binding.

Contoh:

```typescript
interface Env {
  GOOGLE_CLIENT_EMAIL: string;
  GOOGLE_PRIVATE_KEY: string;
  GOOGLE_SHEET_ID: string;
  MCP_API_TOKEN: string;
}
```

Penggunaan:

```typescript
env.GOOGLE_CLIENT_EMAIL;
env.GOOGLE_PRIVATE_KEY;
env.GOOGLE_SHEET_ID;
env.MCP_API_TOKEN;
```

Nama variabel harus sama persis dengan konfigurasi pada Cloudflare.

---

# 7. Cloudflare Workers Deployment

Cloudflare Workers digunakan untuk menjalankan Remote MCP Server agar dapat diakses Claude Chat melalui internet.

## 7.1 Login to Cloudflare

Jalankan:

```bash
npx wrangler login
```

Browser akan terbuka untuk melakukan autentikasi.

Ikuti proses login hingga selesai.

## 7.2 Check wrangler.jsonc

Contoh konfigurasi dasar:

```jsonc
{
  "$schema": "node_modules/wrangler/config-schema.json",
  "name": "warehouse-sparepart-mcp",
  "main": "src/index.ts",
  "compatibility_date": "2026-06-11",
  "compatibility_flags": ["nodejs_compat"],
  "observability": {
    "enabled": true,
  },
}
```

Konfigurasi aktual project dapat memiliki tambahan seperti:

- Durable Objects bindings
- Durable Objects migrations
- Observability
- Compatibility flags
- Environment configuration

Jangan mengganti konfigurasi project secara keseluruhan hanya berdasarkan contoh minimal di atas.

Jika project menggunakan Durable Objects untuk serialisasi mutasi, pastikan binding dan migrations tetap terkonfigurasi sesuai implementasi.

Jangan menyimpan private key atau MCP API Token di `wrangler.jsonc`.

## 7.3 Deploy Worker

Jalankan:

```bash
npm run deploy
```

Atau:

```bash
npx wrangler deploy
```

Tunggu hingga proses deployment selesai.

Cloudflare akan memberikan URL Worker.

Contoh:

```text
https://warehouse-sparepart-mcp.example.workers.dev
```

URL di atas hanya ilustrasi.

## 7.4 Configure Secrets via Cloudflare Dashboard

Setelah Worker tersedia:

1. Buka [Cloudflare Dashboard](https://dash.cloudflare.com/).
2. Masuk ke **Workers & Pages**.
3. Pilih Worker `warehouse-sparepart-mcp`.
4. Buka **Settings**.
5. Cari bagian **Variables and Secrets**.
6. Tambahkan environment variable berikut sebagai Secret:

```text
GOOGLE_CLIENT_EMAIL
GOOGLE_PRIVATE_KEY
GOOGLE_SHEET_ID
MCP_API_TOKEN
```

7. Masukkan nilai aktual.
8. Simpan perubahan.
9. Pastikan perubahan secret diterapkan pada versi Worker yang aktif.

### 7.4.1 Important

Worker membaca Secret melalui environment binding yang sama seperti variabel biasa.

Contoh:

```typescript
env.MCP_API_TOKEN;
```

Tidak perlu mengakses secret melalui mekanisme terpisah di dalam source code.

## 7.5 Configure Secrets via Wrangler CLI

Alternatifnya, gunakan Wrangler CLI.

Contoh:

```bash
npx wrangler secret put MCP_API_TOKEN
```

Wrangler akan meminta nilai secret melalui terminal.

Masukkan token ketika diminta.

Untuk melihat daftar nama secret:

```bash
npx wrangler secret list
```

Perintah tersebut menampilkan daftar nama secret, bukan nilainya.

### 7.5.1 Wrangler Worker Versions Error

Pada proses konfigurasi, pernah ditemukan error:

```text
Secret edit failed. You attempted to modify a secret,
but the latest version of your Worker isn't currently deployed.
```

Pesan tersebut berkaitan dengan mekanisme Worker Versions pada Wrangler v4.

Wrangler dapat menyarankan penggunaan:

```bash
npx wrangler versions secret put MCP_API_TOKEN
```

Perintah tersebut menambahkan secret pada versi baru tanpa langsung mengaktifkannya.

Versi yang memuat secret tersebut perlu di-deploy sesuai alur Worker Versions.

Alternatif lainnya adalah deploy versi Worker terbaru terlebih dahulu, kemudian gunakan:

```bash
npx wrangler secret put MCP_API_TOKEN
```

Ikuti instruksi Wrangler berdasarkan versi yang digunakan.

Jangan menganggap secret sudah aktif hanya karena proses input secret berhasil. Pastikan versi Worker yang aktif benar-benar menggunakan konfigurasi terbaru.

---

# 8. MCP Endpoint Configuration

Setelah Worker berhasil di-deploy, tentukan endpoint MCP yang akan digunakan Claude Chat.

## 8.1 Get Worker URL

Buka:

```text
Cloudflare Dashboard
    -> Workers & Pages
        -> warehouse-sparepart-mcp
            -> Overview
                -> Domains & Routes
```

Salin domain Worker yang tersedia.

Contoh:

```text
https://warehouse-sparepart-mcp.example.workers.dev
```

## 8.2 MCP Endpoint Path

Pada implementasi project ini, endpoint MCP menggunakan path:

```text
/mcp
```

Dengan demikian, endpoint lengkap berbentuk:

```text
https://warehouse-sparepart-mcp.example.workers.dev/mcp
```

Gunakan domain aktual milik Worker.

**Penting:** URL Worker dan MCP endpoint tidak selalu sama. Claude harus menggunakan endpoint yang memang didaftarkan oleh routing aplikasi.

## 8.3 Monitor Worker Logs

Untuk memantau request yang masuk ke Worker:

```bash
npx wrangler tail warehouse-sparepart-mcp
```

Contoh:

```text
Successfully created tail
Connected to warehouse-sparepart-mcp, waiting for logs...

POST https://warehouse-sparepart-mcp.example.workers.dev/mcp - Ok
```

Log ini menunjukkan request mencapai Worker.

Namun, status `Ok` pada log belum cukup untuk memastikan autentikasi dan respons MCP berhasil. Periksa juga HTTP status dan response body.

Tekan `Ctrl+C` untuk menghentikan monitoring.

---

# 9. Testing MCP Server

Sebelum menghubungkan server ke Claude Chat, lakukan pengujian endpoint secara langsung menggunakan `curl`.

Pengujian ini membantu memastikan:

- Worker dapat diakses secara publik.
- Endpoint `/mcp` benar.
- Authentication token valid.
- MCP initialize berhasil.

## 9.1 Generate MCP API Token

Buat token acak menggunakan Node.js:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Contoh output dummy:

```text
0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef
```

Token tersebut memiliki panjang 64 karakter hexadecimal.

Simpan token secara aman sebagai Cloudflare Secret dengan nama:

```text
MCP_API_TOKEN
```

Pastikan token yang disimpan sama dengan token yang nantinya digunakan Claude Chat.

## 9.2 Read Token Securely in Git Bash

Gunakan perintah berikut:

```bash
read -r -s -p "MCP API Token: " MCP_API_TOKEN; echo
```

Penjelasan:

- `read`: membaca input pengguna.
- `-r`: mencegah backslash diperlakukan sebagai escape.
- `-s`: menyembunyikan input ketika diketik.
- `-p`: menampilkan prompt.

Saat mengetik token, karakter tidak akan terlihat. Ini normal.

## 9.3 Check Token Length

Periksa panjang token tanpa menampilkan nilainya:

```bash
echo "Token length: ${#MCP_API_TOKEN}"
```

Jika menggunakan token 32 byte dalam format hexadecimal, hasil yang diharapkan:

```text
Token length: 64
```

Jika hasilnya:

```text
Token length: 0
```

Artinya variabel shell kosong. Masukkan token kembali.

## 9.4 Send MCP Initialize Request

Jalankan request berikut dalam satu baris.

Ganti domain dengan Worker URL aktual.

```bash
curl -i -X POST "https://warehouse-sparepart-mcp.example.workers.dev/mcp" -H "Authorization: Bearer $MCP_API_TOKEN" -H "Content-Type: application/json" -H "Accept: application/json, text/event-stream" -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26","capabilities":{},"clientInfo":{"name":"diagnostic","version":"1.0.0"}}}'
```

Request tersebut mengirimkan:

| Header        | Value                               | Purpose             |
| ------------- | ----------------------------------- | ------------------- |
| Authorization | Bearer token                        | Authentication      |
| Content-Type  | application/json                    | JSON-RPC request    |
| Accept        | application/json, text/event-stream | MCP response format |

## 9.5 Expected Successful Response

Jika konfigurasi benar, hasilnya kurang lebih:

```http
HTTP/1.1 200 OK
Content-Type: application/json
```

Response body:

```json
{
  "result": {
    "protocolVersion": "2025-03-26",
    "capabilities": {
      "tools": {
        "listChanged": true
      }
    },
    "serverInfo": {
      "name": "industrial-spare-parts-warehouse-mcp",
      "version": "1.0.0"
    }
  },
  "jsonrpc": "2.0",
  "id": 1
}
```

Jika memperoleh HTTP 200 dengan response initialize seperti di atas, endpoint berhasil menerima request dan token autentikasi diterima.

## 9.6 Clear Token from Shell

Setelah pengujian selesai:

```bash
unset MCP_API_TOKEN
```

Perintah ini menghapus variabel dari sesi shell saat ini.

---

# 10. Claude Chat Integration

Setelah endpoint berhasil diuji menggunakan `curl`, lanjutkan integrasi dengan Claude Chat.

Claude Chat mendukung custom connector untuk Remote MCP Server.

Dokumentasi resmi:
[Get started with custom connectors using remote MCP](https://support.anthropic.com/)

## 10.1 Add Custom Connector

1. Buka [Claude Chat](https://claude.ai/).
2. Login menggunakan akun Claude.
3. Buka menu **Customize**.
4. Pilih **Connectors**.
5. Klik **Add**.
6. Pilih **Add custom connector**.

Masukkan informasi berikut.

| Field | Value                                                     |
| ----- | --------------------------------------------------------- |
| Name  | Industrial Spare Parts Warehouse                          |
| URL   | `https://warehouse-sparepart-mcp.example.workers.dev/mcp` |

Ganti URL contoh dengan endpoint Worker aktual.

Pastikan URL menggunakan HTTPS dan path `/mcp`.

## 10.2 Configure Authentication

Project ini menggunakan autentikasi Bearer Token.

Header yang diharapkan:

```http
Authorization: Bearer <MCP_API_TOKEN>
```

Jika Claude menyediakan konfigurasi Request Headers, tambahkan:

| Field        | Value                    |
| ------------ | ------------------------ |
| Header Name  | Authorization            |
| Header Value | Bearer YOUR_ACTUAL_TOKEN |

Contoh dummy:

```http
Authorization: Bearer DUMMY_64_CHARACTER_HEX_TOKEN
```

Ganti nilai dummy dengan token aktual yang sama dengan Cloudflare Secret `MCP_API_TOKEN`.

Jangan memasukkan tanda kurung sudut (`<` dan `>`).

### Important Authentication Notes

- Gunakan header `Authorization`.
- Gunakan prefix `Bearer`.
- Jangan mengirim token sebagai query parameter URL.
- Jangan menggunakan token yang berbeda dari Cloudflare Secret.
- Jangan membagikan token kepada pihak lain.

Jika konfigurasi Claude menawarkan pilihan autentikasi yang tidak sesuai dengan implementasi server, jangan memilih OAuth secara sembarangan. Implementasi pada project ini menggunakan static Bearer token melalui request header.

Jika Claude tidak menyediakan konfigurasi custom request header pada alur connector yang digunakan, server perlu mendukung mekanisme autentikasi yang kompatibel dengan pilihan Claude tersebut.

## 10.3 Save Connector

Setelah URL dan autentikasi dikonfigurasi:

1. Simpan connector.
2. Tunggu proses koneksi.
3. Jika berhasil, connector akan tersedia pada daftar Connectors.

## 10.4 Enable Connector in Chat

Untuk menggunakan MCP:

1. Buka percakapan Claude.
2. Klik tombol `+` atau menu tools.
3. Pilih **Connectors**.
4. Aktifkan **Industrial Spare Parts Warehouse**.
5. Mulai gunakan tools yang tersedia.

---

# 11. MCP Tools Testing

Lakukan pengujian secara bertahap.

Mulai dari operasi read-only sebelum mencoba operasi yang mengubah data.

## 11.1 Available MCP Tools

Project ini dirancang memiliki sembilan tools utama.

| Tool                       | Description                                                  |
| -------------------------- | ------------------------------------------------------------ |
| `search_inventory`         | Mencari barang inventory berdasarkan informasi yang tersedia |
| `get_stock_balance`        | Melihat saldo stok inventory                                 |
| `list_low_stock_items`     | Menampilkan barang dengan stok di bawah minimum              |
| `get_transaction_history`  | Melihat riwayat transaksi inventory                          |
| `receive_goods`            | Mencatat penerimaan barang                                   |
| `issue_goods`              | Mencatat pengeluaran barang                                  |
| `create_stock_opname`      | Membuat catatan stock opname                                 |
| `approve_stock_adjustment` | Menyetujui penyesuaian stok                                  |
| `get_warehouse_summary`    | Menampilkan ringkasan inventory warehouse                    |

Pastikan daftar tersebut sesuai dengan tools yang benar-benar terdaftar pada implementasi server.

## 11.2 Test 1: Discover Available Tools

Gunakan prompt:

```text
Tampilkan seluruh tools yang tersedia dari Industrial Spare Parts Warehouse MCP.

Jelaskan nama setiap tool dan fungsinya.

Jangan melakukan perubahan data.
```

Tujuan:

- Memastikan connector aktif.
- Memastikan MCP tools berhasil ditemukan.
- Memastikan nama tools dan deskripsi tersedia.

## 11.3 Test 2: Search Inventory

Gunakan prompt:

```text
Tampilkan seluruh inventory barang yang tersedia.

Sertakan:
- SKU
- Nama barang
- Lokasi
- Stok saat ini
- Satuan
- Minimum stock

Gunakan data aktual dari Google Sheets.

Jangan mengubah data.
```

Tujuan:

- Memastikan koneksi Google Sheets.
- Memastikan inventory dapat dibaca.
- Memastikan hasil pemetaan data sesuai.

## 11.4 Test 3: Get Stock Balance

Gunakan prompt:

```text
Cari informasi stok untuk SKU SP-001.

Tampilkan:
- Nama barang
- Stok berdasarkan lokasi
- Satuan
- Minimum stock
- Riwayat transaksi terakhir
- Status apakah stok berada di bawah minimum stock

Gunakan data aktual dari Google Sheets.

Jangan mengubah data.
```

Dengan data dummy pada bagian sebelumnya, saldo SP-001 di WH-A seharusnya 17 pcs.

## 11.5 Test 4: Receive Goods

Pengujian transaksi harus dilakukan dengan hati-hati.

Gunakan prompt:

```text
Saya ingin menguji proses penerimaan barang untuk:

SKU: SP-001
Quantity: 5 pcs
Location: WH-A

Sebelum melakukan transaksi:
1. Tampilkan nama barang.
2. Tampilkan lokasi penyimpanan.
3. Tampilkan stok saat ini.
4. Tampilkan estimasi stok setelah transaksi.

Jangan eksekusi transaksi sebelum saya memberikan konfirmasi eksplisit.
```

Periksa terlebih dahulu hasil yang diberikan Claude.

Jangan mengizinkan transaksi dijalankan sebelum memastikan data barang, lokasi, dan jumlah sudah benar.

Jika transaksi disetujui pada data dummy:

```text
Stock Before: 17 pcs
Receive: 5 pcs
Stock After: 22 pcs
```

Setelah transaksi, periksa kembali saldo dan transaction history.

---

# 12. Troubleshooting

Bagian ini merangkum beberapa kendala yang ditemukan selama proses setup dan deployment.

## 12.1 Claude: Couldn't Reach Server

Contoh pesan:

```text
Couldn't reach Industrial Spare Parts Warehouse.

You can check the server URL and verify the server is running.
```

Kemungkinan penyebab:

- URL Worker salah.
- Path MCP salah.
- Worker belum di-deploy.
- Domain belum tersedia secara publik.
- Authentication belum dikonfigurasi.
- Endpoint tidak dapat diakses oleh Claude.

### Troubleshooting Steps

1. Pastikan Worker sudah berhasil di-deploy.
2. Pastikan URL menggunakan HTTPS.
3. Pastikan path `/mcp` benar.
4. Jalankan monitoring:

```bash
npx wrangler tail warehouse-sparepart-mcp
```

5. Coba koneksi ulang dari Claude.
6. Perhatikan apakah request masuk ke Worker.
7. Jalankan tes `curl` initialize.

Interpretasi:

| Condition                     | Possible Cause                                   |
| ----------------------------- | ------------------------------------------------ |
| Tidak ada request pada tail   | URL, routing, atau koneksi publik bermasalah     |
| Request masuk tetapi HTTP 401 | Authentication token bermasalah                  |
| Request masuk tetapi HTTP 404 | Path endpoint salah                              |
| Request masuk tetapi HTTP 500 | Error pada aplikasi atau integrasi Google Sheets |

Log `Ok` saja tidak menjamin seluruh proses MCP berhasil. Periksa juga response HTTP.

## 12.2 HTTP 401 Unauthorized

Contoh response:

```http
HTTP/1.1 401 Unauthorized
```

```json
{
  "error": "Unauthorized",
  "message": "Invalid authentication token."
}
```

Artinya Worker menerima request tetapi token autentikasi tidak valid.

Kemungkinan penyebab:

1. Token yang dikirim salah.
2. Token yang disimpan di Cloudflare berbeda.
3. Environment variable kosong.
4. Header Authorization tidak sesuai.
5. Secret belum diterapkan pada versi Worker aktif.
6. Claude masih menggunakan token lama.

### Troubleshooting

Periksa token length:

```bash
echo "Token length: ${#MCP_API_TOKEN}"
```

Untuk token hexadecimal 32 byte:

```text
Token length: 64
```

Jika hasilnya `0`, variabel kosong.

Baca ulang token:

```bash
read -r -s -p "MCP API Token: " MCP_API_TOKEN; echo
```

Kemudian ulangi:

```bash
echo "Token length: ${#MCP_API_TOKEN}"
```

Pastikan request menggunakan:

```http
Authorization: Bearer YOUR_ACTUAL_TOKEN
```

Pastikan token yang diuji sama persis dengan `MCP_API_TOKEN` pada Worker aktif.

### Real Troubleshooting Case

Pada proses setup project ini, percobaan awal menghasilkan:

```http
HTTP/1.1 401 Unauthorized
```

Setelah dilakukan pemeriksaan, variabel token dibaca kembali menggunakan:

```bash
read -r -s -p "MCP API Token: " MCP_API_TOKEN; echo
```

Hasil pemeriksaan:

```text
Token length: 64
```

Setelah itu, request initialize berhasil menghasilkan:

```http
HTTP/1.1 200 OK
```

Dengan response:

```json
{
  "result": {
    "protocolVersion": "2025-03-26",
    "capabilities": {
      "tools": {
        "listChanged": true
      }
    },
    "serverInfo": {
      "name": "industrial-spare-parts-warehouse-mcp",
      "version": "1.0.0"
    }
  },
  "jsonrpc": "2.0",
  "id": 1
}
```

Kesimpulan: sebelum mengubah secret atau melakukan deployment ulang, pastikan variabel shell benar-benar berisi token.

## 12.3 Token Length Is 0

Contoh:

```text
Token length: 0
```

Artinya variabel `MCP_API_TOKEN` kosong.

Solusi:

```bash
read -r -s -p "MCP API Token: " MCP_API_TOKEN; echo
```

Masukkan token ketika diminta.

Jangan khawatir jika karakter tidak terlihat ketika diketik. Itu memang perilaku dari opsi `-s`.

## 12.4 HTTP 404 Not Found

Kemungkinan penyebab:

- URL endpoint salah.
- Path `/mcp` tidak disertakan.
- Routing Worker tidak sesuai.

Solusi:

1. Periksa URL Worker.
2. Periksa routing pada source code.
3. Pastikan endpoint MCP menggunakan path yang benar.
4. Uji kembali menggunakan `curl`.

Contoh endpoint:

```text
https://warehouse-sparepart-mcp.example.workers.dev/mcp
```

## 12.5 HTTP 405 Method Not Allowed

Kemungkinan penyebab:

- HTTP method tidak didukung oleh route.
- Konfigurasi transport MCP tidak sesuai.

Solusi:

1. Pastikan endpoint mendukung POST untuk JSON-RPC request.
2. Periksa implementasi MCP transport.
3. Cocokkan konfigurasi dengan dokumentasi MCP SDK yang digunakan.

## 12.6 HTTP 406 Not Acceptable

Kemungkinan penyebab:

- Header `Accept` tidak sesuai dengan transport MCP.

Gunakan header pengujian:

```http
Content-Type: application/json
Accept: application/json, text/event-stream
```

## 12.7 HTTP 500 Internal Server Error

Kemungkinan penyebab:

- Google Service Account credentials salah.
- Private key tidak terbaca.
- Spreadsheet ID salah.
- Worksheet tidak ditemukan.
- Header spreadsheet tidak sesuai mapping.
- Error pada business logic.

### Troubleshooting

Pantau log:

```bash
npx wrangler tail warehouse-sparepart-mcp
```

Kemudian ulangi request yang menyebabkan error.

Periksa konfigurasi berikut:

```text
GOOGLE_CLIENT_EMAIL
GOOGLE_PRIVATE_KEY
GOOGLE_SHEET_ID
```

Pastikan seluruh secret tersedia pada versi Worker yang aktif.

Jangan mencetak private key atau token ke log.

## 12.8 Google Sheets API 403 Permission Denied

Kemungkinan penyebab:

- Spreadsheet belum dibagikan ke Service Account.
- Email Service Account salah.
- Google Sheets API belum diaktifkan.
- Project Google Cloud yang digunakan berbeda.

Solusi:

1. Buka Google Spreadsheet.
2. Klik Share.
3. Pastikan Service Account email terdaftar.
4. Pastikan permission Editor.
5. Periksa Google Sheets API pada Cloud Console.

Contoh email:

```text
warehouse-mcp-service@warehouse-sparepart-mcp-demo.iam.gserviceaccount.com
```

## 12.9 Google Spreadsheet Not Found

Kemungkinan penyebab:

- Spreadsheet ID salah.
- Yang dimasukkan adalah URL lengkap.
- Spreadsheet belum dibagikan ke Service Account.

Solusi:

Pastikan `GOOGLE_SHEET_ID` hanya berisi ID.

Contoh benar:

```text
1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789abcd
```

Contoh yang tidak sesuai jika aplikasi mengharapkan ID saja:

```text
https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789abcd/edit
```

## 12.10 Private Key Error

Kemungkinan penyebab:

- Private key terpotong.
- Newline tidak diproses.
- Private key berasal dari Service Account berbeda.
- Key sudah dicabut.

Solusi:

1. Pastikan `GOOGLE_CLIENT_EMAIL` dan `GOOGLE_PRIVATE_KEY` berasal dari Service Account yang sama.
2. Periksa format private key.
3. Pastikan newline ditangani dengan benar.
4. Jika key dicabut, buat key baru.
5. Perbarui secret pada Cloudflare.

Jangan mengirimkan private key untuk keperluan debugging.

## 12.11 Wrangler Secret Deployment Error

Contoh:

```text
The latest version of your Worker isn't currently deployed.
```

Error ini pernah ditemukan ketika menambahkan secret melalui Wrangler v4.

Solusi yang dapat digunakan sesuai alur Worker Versions:

```bash
npx wrangler versions secret put MCP_API_TOKEN
```

Kemudian deploy versi yang memuat secret tersebut sesuai instruksi Wrangler.

Alternatifnya:

1. Deploy versi Worker terbaru.
2. Jalankan `wrangler secret put`.
3. Pastikan perubahan secret sudah diterapkan pada versi aktif.

Selalu periksa dokumentasi Wrangler sesuai versi yang terpasang.

## 12.12 MCP Connected but Tools Are Not Available

Kemungkinan penyebab:

- Tools belum diregistrasikan.
- Proses `tools/list` gagal.
- Connector belum diaktifkan pada percakapan.
- Error pada implementasi tool registration.

Solusi:

1. Buka konfigurasi connector.
2. Pastikan connector aktif.
3. Periksa daftar tools.
4. Pantau log Worker.
5. Periksa implementasi registrasi MCP tools.

---

# 13. Security Best Practices

Karena aplikasi memiliki akses ke data inventory dan dapat melakukan perubahan transaksi, keamanan perlu diperhatikan.

### 13.1 Protect Credentials

Jangan commit file berikut:

```text
.dev.vars
.env
.env.*
service-account.json
credentials.json
```

Pastikan seluruh file credential masuk `.gitignore`.

### 13.2 Use Cloudflare Secrets

Simpan informasi sensitif melalui Cloudflare Secrets.

Jangan menyimpan:

- Google private key.
- MCP API token.
- Credential lainnya.

di source code atau file konfigurasi publik.

### 13.3 Rotate MCP Token

Jika token terindikasi bocor:

1. Generate token baru.
2. Perbarui `MCP_API_TOKEN` pada Cloudflare.
3. Pastikan versi Worker terbaru aktif.
4. Perbarui Authorization header pada Claude Connector.
5. Uji kembali endpoint MCP.

### 13.4 Limit Google Service Account Access

Berikan Service Account akses hanya ke spreadsheet yang dibutuhkan.

Hindari memberikan role Google Cloud yang terlalu luas.

### 13.5 Protect Inventory Transactions

Pastikan sistem menerapkan:

- Input validation.
- Idempotency key.
- Append-only transaction ledger.
- Negative stock prevention.
- Explicit stock adjustment approval.
- Transaction history.
- Authentication.

### 13.6 Backup Google Spreadsheet

Lakukan backup secara berkala.

Jangan menjadikan satu spreadsheet sebagai satu-satunya salinan data operasional.

### 13.7 Production Considerations

Sebelum digunakan sebagai sistem operasional perusahaan, evaluasi:

- Database transaksional.
- Role-based access control.
- User-level authentication.
- Audit logging.
- Rate limiting.
- Monitoring.
- Backup and recovery.
- Concurrency control.
- Data integrity.

---

# 14. Final Checklist

Gunakan checklist berikut untuk memastikan seluruh konfigurasi telah dilakukan.

## Google Cloud Console

- [ ] Google Cloud project berhasil dibuat.
- [ ] Google Sheets API sudah aktif.
- [ ] Service Account berhasil dibuat.
- [ ] JSON private key berhasil diunduh.
- [ ] Service Account email sudah dicatat.

## Google Spreadsheet

- [ ] Template Excel berhasil di-upload.
- [ ] Excel berhasil dikonversi menjadi Google Sheets.
- [ ] Spreadsheet ID sudah dicatat.
- [ ] Spreadsheet sudah dibagikan kepada Service Account.
- [ ] Service Account memiliki permission Editor.
- [ ] Nama worksheet sesuai dengan source code.
- [ ] Header kolom sesuai dengan mapping aplikasi.

## Project Configuration

- [ ] Node.js dan npm tersedia.
- [ ] Dependencies berhasil di-install.
- [ ] Wrangler berhasil dijalankan.
- [ ] TypeScript check berhasil.
- [ ] Unit test berhasil.
- [ ] `.dev.vars` sudah dibuat untuk local development.
- [ ] `.dev.vars` sudah masuk `.gitignore`.

## Cloudflare Deployment

- [ ] Wrangler sudah login.
- [ ] `wrangler.jsonc` sudah dikonfigurasi.
- [ ] Worker berhasil di-deploy.
- [ ] Domain HTTPS tersedia.
- [ ] MCP endpoint `/mcp` dapat diakses.
- [ ] Google credentials sudah disimpan sebagai Secrets.
- [ ] MCP API token sudah disimpan sebagai Secret.
- [ ] Secret sudah diterapkan pada versi Worker aktif.

## MCP Testing

- [ ] MCP token berhasil dibuat.
- [ ] Token length sesuai.
- [ ] `curl` initialize berhasil.
- [ ] HTTP response menunjukkan 200 OK.
- [ ] MCP server memberikan response initialize yang valid.
- [ ] Worker logs menunjukkan request berhasil diterima.

## Claude Chat Integration

- [ ] Custom connector berhasil dibuat.
- [ ] Endpoint URL sudah benar.
- [ ] Authentication header sudah dikonfigurasi.
- [ ] Bearer token sesuai dengan Cloudflare Secret.
- [ ] Connector berhasil terhubung.
- [ ] MCP tools berhasil ditemukan.
- [ ] Operasi read-only berhasil.
- [ ] Operasi tulis diuji menggunakan data dummy dan konfirmasi eksplisit.

---

# 15. Official References

Dokumentasi resmi yang dapat digunakan sebagai referensi tambahan.

### Google Cloud

- [Google Cloud Console](https://console.cloud.google.com/)
- [Google Sheets API](https://console.cloud.google.com/marketplace/product/google/sheets.googleapis.com)
- [Google Cloud Service Accounts](https://cloud.google.com/iam/docs/service-accounts)
- [Google Sheets API Documentation](https://developers.google.com/sheets/api)

### Cloudflare

- [Cloudflare Workers](https://developers.cloudflare.com/workers/)
- [Wrangler CLI](https://developers.cloudflare.com/workers/wrangler/)
- [Cloudflare Workers Secrets](https://developers.cloudflare.com/workers/configuration/secrets/)
- [Cloudflare Workers Versions](https://developers.cloudflare.com/workers/configuration/versions-and-deployments/)

### Model Context Protocol

- [MCP Official Documentation](https://modelcontextprotocol.io/)
- [MCP TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk)

### Claude

- [Claude Chat](https://claude.ai/)
- [Custom Connectors Documentation](https://support.anthropic.com/)

---

## Final Notes

Dokumentasi ini disusun berdasarkan proses setup dan deployment PoC Industrial Spare Parts Warehouse MCP.

Sebelum melakukan deployment ulang atau perubahan konfigurasi, selalu periksa kesesuaian:

1. Nama environment variables.
2. Nama worksheet dan header spreadsheet.
3. MCP endpoint dan routing.
4. Authentication mechanism.
5. Cloudflare Worker bindings dan migrations.
6. Business rules pada source code.

Contoh konfigurasi dan data pada dokumentasi ini tidak menggantikan source code aktual. Jika terdapat perbedaan antara dokumentasi dan implementasi, source code serta konfigurasi deployment yang aktif harus dijadikan acuan.
