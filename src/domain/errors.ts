export const ERROR_CODES = {
  VALIDATION_ERROR: "VALIDATION_ERROR",
  ITEM_NOT_FOUND: "ITEM_NOT_FOUND",
  ITEM_INACTIVE: "ITEM_INACTIVE",
  REFERENCE_NOT_FOUND: "REFERENCE_NOT_FOUND",
  INSUFFICIENT_STOCK: "INSUFFICIENT_STOCK",
  DUPLICATE_ID: "DUPLICATE_ID",
  IDEMPOTENCY_CONFLICT: "IDEMPOTENCY_CONFLICT",
  LOCK_UNAVAILABLE: "LOCK_UNAVAILABLE",
  SHEETS_API_ERROR: "SHEETS_API_ERROR",
  STALE_STOCK_COUNT: "STALE_STOCK_COUNT",
  FORBIDDEN: "FORBIDDEN",
  INTERNAL_ERROR: "INTERNAL_ERROR",
} as const;

export type ErrorCode = (typeof ERROR_CODES)[keyof typeof ERROR_CODES];

export class DomainError extends Error {
  public readonly code: ErrorCode;
  public readonly retryable: boolean;
  public readonly details?: unknown;

  constructor(code: ErrorCode, message: string, retryable = false, details?: unknown) {
    super(message);
    this.name = "DomainError";
    this.code = code;
    this.retryable = retryable;
    this.details = details;
  }
}
