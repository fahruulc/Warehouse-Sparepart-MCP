import { DomainError, ERROR_CODES } from "./errors.js";

const CONTINUOUS_UNITS = new Set(["L", "LTR", "LITER", "M", "METER", "KG", "KILOGRAM"]);

/**
 * Rounds a number to a fixed precision to prevent floating-point drift (e.g. 0.1 + 0.2).
 */
export function roundPrecision(val: number, decimals = 3): number {
  const factor = Math.pow(10, decimals);
  return Math.round((val + Number.EPSILON) * factor) / factor;
}

/**
 * Validates transaction and count quantities based on item unit.
 * Discrete units (PCS, SET, etc.) require whole integers.
 * Continuous units (L, KG, etc.) allow up to 3 decimal places.
 */
export function validateQuantity(
  quantity: number,
  unit: string,
  options?: { allowZero?: boolean }
): number {
  if (typeof quantity !== "number" || !Number.isFinite(quantity) || Number.isNaN(quantity)) {
    throw new DomainError(
      ERROR_CODES.VALIDATION_ERROR,
      `Quantity must be a valid finite number, received: ${quantity}`
    );
  }

  if (options?.allowZero) {
    if (quantity < 0) {
      throw new DomainError(
        ERROR_CODES.VALIDATION_ERROR,
        `Quantity cannot be negative, received: ${quantity}`
      );
    }
  } else {
    if (quantity <= 0) {
      throw new DomainError(
        ERROR_CODES.VALIDATION_ERROR,
        `Transaction quantity must be strictly greater than zero, received: ${quantity}`
      );
    }
  }

  const normalizedUnit = unit.trim().toUpperCase();
  const isContinuous = CONTINUOUS_UNITS.has(normalizedUnit);

  if (!isContinuous) {
    if (!Number.isInteger(quantity)) {
      throw new DomainError(
        ERROR_CODES.VALIDATION_ERROR,
        `Quantity for discrete unit '${unit}' must be a whole integer, received: ${quantity}`
      );
    }
    return quantity;
  }

  // Continuous unit: verify max 3 decimal places
  const rounded = roundPrecision(quantity, 3);
  if (Math.abs(rounded - quantity) > 1e-6) {
    throw new DomainError(
      ERROR_CODES.VALIDATION_ERROR,
      `Quantity for continuous unit '${unit}' cannot exceed 3 decimal places, received: ${quantity}`
    );
  }

  return rounded;
}
