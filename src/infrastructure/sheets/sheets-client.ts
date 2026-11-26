import { DomainError, ERROR_CODES } from "../../domain/errors.js";
import type { GoogleAuth } from "../auth/google-auth.js";

export interface SpreadsheetMetadata {
  spreadsheetId: string;
  title: string;
  sheetNames: string[];
}

export interface AppendValuesResult {
  spreadsheetId: string;
  tableRange?: string | undefined;
  updatedRange: string;
  updatedRows: number;
  updatedColumns: number;
  updatedCells: number;
}

export interface GoogleSheetsClientOptions {
  spreadsheetId: string;
  auth: GoogleAuth;
  baseUrl?: string;
  fetchFn?: typeof fetch;
}

export class GoogleSheetsClient {
  private spreadsheetId: string;
  private auth: GoogleAuth;
  private baseUrl: string;
  private fetchFn: typeof fetch;

  constructor(options: GoogleSheetsClientOptions) {
    this.spreadsheetId = options.spreadsheetId;
    this.auth = options.auth;
    this.baseUrl = options.baseUrl ?? "https://sheets.googleapis.com/v4/spreadsheets";
    this.fetchFn = options.fetchFn ?? fetch.bind(globalThis);
  }

  /**
   * Safe fetch with OAuth2 Bearer token and error sanitation.
   */
  private async request<T>(endpoint: string, init?: RequestInit): Promise<T> {
    const token = await this.auth.getAccessToken();
    const url = `${this.baseUrl}/${this.spreadsheetId}${endpoint}`;

    const headers = new Headers(init?.headers);
    headers.set("Authorization", `Bearer ${token}`);
    headers.set("Accept", "application/json");

    let response: Response;
    try {
      response = await this.fetchFn(url, {
        ...init,
        headers,
      });
    } catch (netErr) {
      throw new DomainError(
        ERROR_CODES.SHEETS_API_ERROR,
        `Network error communicating with Google Sheets API: ${netErr instanceof Error ? netErr.message : "Unknown error"}`,
        true
      );
    }

    if (!response.ok) {
      let message = `Google Sheets API error (${response.status})`;
      let isRetryable = response.status === 429 || response.status >= 500;

      try {
        const errorBody = (await response.json()) as { error?: { message?: string; status?: string; code?: number } };
        if (errorBody.error?.message) {
          message += `: ${errorBody.error.message}`;
        }
      } catch {
        message += `: ${response.statusText}`;
      }

      // Map common error status codes to helpful domain messages
      if (response.status === 404) {
        throw new DomainError(
          ERROR_CODES.SHEETS_API_ERROR,
          `Spreadsheet with ID '${this.spreadsheetId}' was not found. Please verify GOOGLE_SHEETS_SPREADSHEET_ID.`,
          false
        );
      }
      if (response.status === 403) {
        throw new DomainError(
          ERROR_CODES.SHEETS_API_ERROR,
          "Permission denied accessing spreadsheet. Ensure the sheet is shared with the Google Service Account email.",
          false
        );
      }

      throw new DomainError(ERROR_CODES.SHEETS_API_ERROR, message, isRetryable);
    }

    return (await response.json()) as T;
  }

  /**
   * Fetches metadata for the configured spreadsheet, including all worksheet titles.
   */
  public async getMetadata(): Promise<SpreadsheetMetadata> {
    const data = await this.request<{
      spreadsheetId: string;
      properties: { title: string };
      sheets: Array<{ properties: { title: string; sheetId: number } }>;
    }>("?fields=spreadsheetId,properties.title,sheets.properties(sheetId,title)");

    return {
      spreadsheetId: data.spreadsheetId,
      title: data.properties.title,
      sheetNames: data.sheets.map((s) => s.properties.title),
    };
  }

  /**
   * Reads values from a specified A1 notation range (e.g., 'items!A1:M').
   */
  public async getValues(range: string): Promise<string[][]> {
    const encodedRange = encodeURIComponent(range);
    const data = await this.request<{
      range: string;
      majorDimension: string;
      values?: string[][];
    }>(`/values/${encodedRange}`);

    return data.values ?? [];
  }

  /**
   * Reads multiple ranges in a single batch request to conserve Google API quota.
   */
  public async batchGetValues(ranges: string[]): Promise<Map<string, string[][]>> {
    if (ranges.length === 0) {
      return new Map();
    }

    const queryParams = ranges.map((r) => `ranges=${encodeURIComponent(r)}`).join("&");
    const data = await this.request<{
      spreadsheetId: string;
      valueRanges: Array<{
        range: string;
        values?: string[][];
      }>;
    }>(`/values:batchGet?${queryParams}`);

    const resultMap = new Map<string, string[][]>();
    for (const vr of data.valueRanges) {
      resultMap.set(vr.range, vr.values ?? []);
    }
    return resultMap;
  }

  /**
   * Safely appends rows to a worksheet range using atomic INSERT_ROWS.
   */
  public async appendValues(
    range: string,
    rows: (string | number | boolean | null)[][],
    options?: { valueInputOption?: "USER_ENTERED" | "RAW" }
  ): Promise<AppendValuesResult> {
    const valueInputOption = options?.valueInputOption ?? "USER_ENTERED";
    const encodedRange = encodeURIComponent(range);

    const data = await this.request<{
      spreadsheetId: string;
      tableRange?: string;
      updates: {
        updatedRange: string;
        updatedRows: number;
        updatedColumns: number;
        updatedCells: number;
      };
    }>(`/values/${encodedRange}:append?valueInputOption=${valueInputOption}&insertDataOption=INSERT_ROWS`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        values: rows,
      }),
    });

    return {
      spreadsheetId: data.spreadsheetId,
      tableRange: data.tableRange,
      updatedRange: data.updates.updatedRange,
      updatedRows: data.updates.updatedRows,
      updatedColumns: data.updates.updatedColumns,
      updatedCells: data.updates.updatedCells,
    };
  }
}
