import { describe, expect, it, vi } from "vitest";
import type { GoogleAuth } from "../../src/infrastructure/auth/google-auth.js";
import { GoogleSheetsClient } from "../../src/infrastructure/sheets/sheets-client.js";

describe("GoogleSheetsClient", () => {
  const mockAuth = {
    getAccessToken: vi.fn().mockResolvedValue("mock-token"),
  } as unknown as GoogleAuth;

  it("should fetch spreadsheet metadata", async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        spreadsheetId: "test-sheet-id",
        properties: { title: "Industrial Spare Parts Database" },
        sheets: [
          { properties: { sheetId: 0, title: "items" } },
          { properties: { sheetId: 1, title: "transactions" } },
        ],
      }),
    } as unknown as Response);

    const client = new GoogleSheetsClient({
      spreadsheetId: "test-sheet-id",
      auth: mockAuth,
      fetchFn: mockFetch as unknown as typeof fetch,
    });

    const metadata = await client.getMetadata();
    expect(metadata.spreadsheetId).toBe("test-sheet-id");
    expect(metadata.title).toBe("Industrial Spare Parts Database");
    expect(metadata.sheetNames).toEqual(["items", "transactions"]);
  });

  it("should fetch range values", async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        range: "items!A1:B2",
        majorDimension: "ROWS",
        values: [
          ["sku", "item_name"],
          ["SP-001", "Hydraulic Filter"],
        ],
      }),
    } as unknown as Response);

    const client = new GoogleSheetsClient({
      spreadsheetId: "test-sheet-id",
      auth: mockAuth,
      fetchFn: mockFetch as unknown as typeof fetch,
    });

    const rows = await client.getValues("items!A1:B2");
    expect(rows).toEqual([
      ["sku", "item_name"],
      ["SP-001", "Hydraulic Filter"],
    ]);
  });

  it("should batch get multiple ranges", async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        spreadsheetId: "test-sheet-id",
        valueRanges: [
          { range: "categories!A1:B2", values: [["category_id", "category_name"]] },
          { range: "locations!A1:B2", values: [["location_id", "warehouse_code"]] },
        ],
      }),
    } as unknown as Response);

    const client = new GoogleSheetsClient({
      spreadsheetId: "test-sheet-id",
      auth: mockAuth,
      fetchFn: mockFetch as unknown as typeof fetch,
    });

    const resultMap = await client.batchGetValues(["categories!A1:B2", "locations!A1:B2"]);
    expect(resultMap.get("categories!A1:B2")).toEqual([["category_id", "category_name"]]);
    expect(resultMap.get("locations!A1:B2")).toEqual([["location_id", "warehouse_code"]]);
  });

  it("should append rows using USER_ENTERED and INSERT_ROWS", async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        spreadsheetId: "test-sheet-id",
        tableRange: "transactions!A1:N10",
        updates: {
          updatedRange: "transactions!A11:N11",
          updatedRows: 1,
          updatedColumns: 14,
          updatedCells: 14,
        },
      }),
    } as unknown as Response);

    const client = new GoogleSheetsClient({
      spreadsheetId: "test-sheet-id",
      auth: mockAuth,
      fetchFn: mockFetch as unknown as typeof fetch,
    });

    const appendRes = await client.appendValues("transactions!A:N", [["TXN-1", "2026-11-26", "RECEIVE"]]);
    expect(appendRes.updatedRows).toBe(1);
    expect(appendRes.updatedRange).toBe("transactions!A11:N11");
    expect(mockFetch).toHaveBeenCalledWith(
      expect.stringContaining("valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS"),
      expect.objectContaining({ method: "POST" })
    );
  });

  it("should format clean DomainError on 404 (spreadsheet not found)", async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 404,
      statusText: "Not Found",
      json: async () => ({ error: { message: "Requested entity was not found." } }),
    } as unknown as Response);

    const client = new GoogleSheetsClient({
      spreadsheetId: "missing-sheet-id",
      auth: mockAuth,
      fetchFn: mockFetch as unknown as typeof fetch,
    });

    await expect(client.getMetadata()).rejects.toThrow(
      "Spreadsheet with ID 'missing-sheet-id' was not found. Please verify GOOGLE_SHEETS_SPREADSHEET_ID."
    );
  });

  it("should format clean DomainError on 403 (forbidden)", async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 403,
      statusText: "Forbidden",
      json: async () => ({ error: { message: "The caller does not have permission" } }),
    } as unknown as Response);

    const client = new GoogleSheetsClient({
      spreadsheetId: "forbidden-sheet-id",
      auth: mockAuth,
      fetchFn: mockFetch as unknown as typeof fetch,
    });

    await expect(client.getValues("items!A1:B2")).rejects.toThrow(
      "Permission denied accessing spreadsheet. Ensure the sheet is shared with the Google Service Account email."
    );
  });

  it("should mark 429 and 500 errors as retryable", async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 429,
      statusText: "Too Many Requests",
      json: async () => ({ error: { message: "Quota exceeded for quota metric 'Read requests'" } }),
    } as unknown as Response);

    const client = new GoogleSheetsClient({
      spreadsheetId: "test-sheet-id",
      auth: mockAuth,
      fetchFn: mockFetch as unknown as typeof fetch,
    });

    try {
      await client.getValues("items!A1:B2");
      expect.unreachable();
    } catch (err: any) {
      expect(err.code).toBe("SHEETS_API_ERROR");
      expect(err.retryable).toBe(true);
      expect(err.message).toContain("Quota exceeded");
    }
  });
});
