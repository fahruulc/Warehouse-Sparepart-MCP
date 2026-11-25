import { z } from "zod";

export const EnvSchema = z.object({
  GOOGLE_SERVICE_ACCOUNT_EMAIL: z.string().email().optional(),
  GOOGLE_PRIVATE_KEY: z.string().min(1).optional(),
  GOOGLE_SHEETS_SPREADSHEET_ID: z.string().min(1).optional(),
  MCP_AUTH_TOKEN: z.string().min(1).optional(),
  ENVIRONMENT: z.enum(["development", "production", "test"]).default("development"),
});

export type Env = z.infer<typeof EnvSchema> & {
  [key: string]: unknown;
};

export interface ConfigValidationResult {
  isValid: boolean;
  isSheetsConfigured: boolean;
  isAuthProtected: boolean;
  missingFields: string[];
}

export function validateEnv(rawEnv: unknown): Env {
  const result = EnvSchema.safeParse(rawEnv ?? {});
  if (!result.success) {
    const formatted = result.error.format();
    throw new Error(`Environment validation failed: ${JSON.stringify(formatted)}`);
  }
  return result.data;
}

export function inspectConfig(env: Env): ConfigValidationResult {
  const missingFields: string[] = [];

  if (!env.GOOGLE_SERVICE_ACCOUNT_EMAIL) {
    missingFields.push("GOOGLE_SERVICE_ACCOUNT_EMAIL");
  }
  if (!env.GOOGLE_PRIVATE_KEY) {
    missingFields.push("GOOGLE_PRIVATE_KEY");
  }
  if (!env.GOOGLE_SHEETS_SPREADSHEET_ID) {
    missingFields.push("GOOGLE_SHEETS_SPREADSHEET_ID");
  }

  const isSheetsConfigured = missingFields.length === 0;
  const isAuthProtected = Boolean(env.MCP_AUTH_TOKEN && env.MCP_AUTH_TOKEN.trim().length > 0);

  return {
    isValid: true,
    isSheetsConfigured,
    isAuthProtected,
    missingFields,
  };
}
