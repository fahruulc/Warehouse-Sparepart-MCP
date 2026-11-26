import { z } from "zod";

export const EnvSchema = z.object({
  GOOGLE_SERVICE_ACCOUNT_EMAIL: z.string().email().optional(),
  GOOGLE_CLIENT_EMAIL: z.string().email().optional(),
  GOOGLE_PRIVATE_KEY: z.string().min(1).optional(),
  GOOGLE_SHEETS_SPREADSHEET_ID: z.string().min(1).optional(),
  GOOGLE_SHEET_ID: z.string().min(1).optional(),
  MCP_AUTH_TOKEN: z.string().min(1).optional(),
  MCP_API_TOKEN: z.string().min(1).optional(),
  ENVIRONMENT: z.enum(["development", "production", "test"]).default("development"),
});

export type Env = z.infer<typeof EnvSchema> & {
  WAREHOUSE_MUTEX?: {
    idFromName(name: string): unknown;
    get(id: unknown): unknown;
  };
  [key: string]: unknown;
};

export interface ConfigValidationResult {
  isValid: boolean;
  isSheetsConfigured: boolean;
  isAuthProtected: boolean;
  isDurableObjectBound: boolean;
  missingFields: string[];
}

export function validateEnv(rawEnv: unknown): Env {
  const result = EnvSchema.safeParse(rawEnv ?? {});
  if (!result.success) {
    const formatted = result.error.format();
    throw new Error(`Environment validation failed: ${JSON.stringify(formatted)}`);
  }
  return {
    ...result.data,
    ...(typeof rawEnv === "object" && rawEnv !== null ? rawEnv : {}),
  } as Env;
}

export function inspectConfig(env: Env): ConfigValidationResult {
  const missingFields: string[] = [];

  const clientEmail = env.GOOGLE_CLIENT_EMAIL || env.GOOGLE_SERVICE_ACCOUNT_EMAIL;
  if (!clientEmail) {
    missingFields.push("GOOGLE_CLIENT_EMAIL / GOOGLE_SERVICE_ACCOUNT_EMAIL");
  }
  if (!env.GOOGLE_PRIVATE_KEY) {
    missingFields.push("GOOGLE_PRIVATE_KEY");
  }
  const sheetId = env.GOOGLE_SHEET_ID || env.GOOGLE_SHEETS_SPREADSHEET_ID;
  if (!sheetId) {
    missingFields.push("GOOGLE_SHEET_ID / GOOGLE_SHEETS_SPREADSHEET_ID");
  }

  const isSheetsConfigured = missingFields.length === 0;
  const authToken = env.MCP_API_TOKEN || env.MCP_AUTH_TOKEN;
  const isAuthProtected = Boolean(authToken && authToken.trim().length > 0);
  const isDurableObjectBound = Boolean(env.WAREHOUSE_MUTEX);

  return {
    isValid: true,
    isSheetsConfigured,
    isAuthProtected,
    isDurableObjectBound,
    missingFields,
  };
}
