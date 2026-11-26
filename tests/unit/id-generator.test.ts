import { describe, expect, it } from "vitest";
import { generateOpnameId, generateTransactionId } from "../../src/infrastructure/utils/id-generator.js";

describe("ID Generator", () => {
  it("should generate transaction IDs matching TXN-YYYYMMDD-XXXX format", () => {
    const fixedDate = new Date("2026-11-26T10:00:00Z");
    const txnId = generateTransactionId(fixedDate);

    expect(txnId).toMatch(/^TXN-20261126-[A-F0-9]{4}$/);
  });

  it("should generate opname IDs matching OPN-YYYYMMDD-XXXX format", () => {
    const fixedDate = new Date("2026-11-26T10:00:00Z");
    const opnId = generateOpnameId(fixedDate);

    expect(opnId).toMatch(/^OPN-20261126-[A-F0-9]{4}$/);
  });

  it("should generate unique IDs across multiple consecutive calls", () => {
    const ids = new Set<string>();
    for (let i = 0; i < 50; i++) {
      ids.add(generateTransactionId());
    }
    expect(ids.size).toBe(50);
  });
});
