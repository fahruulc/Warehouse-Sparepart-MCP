/**
 * Unique ID generator for transactions and opname counts
 */

function formatLocalDate(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  const d = String(date.getUTCDate()).padStart(2, "0");
  return `${y}${m}${d}`;
}

function randomHex(length: number): string {
  const bytes = new Uint8Array(Math.ceil(length / 2));
  crypto.getRandomValues(bytes);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")
    .slice(0, length)
    .toUpperCase();
}

/**
 * Generates an immutable transaction ID formatted as TXN-YYYYMMDD-XXXX
 */
export function generateTransactionId(date: Date = new Date()): string {
  const dateStr = formatLocalDate(date);
  const suffix = randomHex(4);
  return `TXN-${dateStr}-${suffix}`;
}

/**
 * Generates a stock opname ID formatted as OPN-YYYYMMDD-XXXX
 */
export function generateOpnameId(date: Date = new Date()): string {
  const dateStr = formatLocalDate(date);
  const suffix = randomHex(4);
  return `OPN-${dateStr}-${suffix}`;
}
