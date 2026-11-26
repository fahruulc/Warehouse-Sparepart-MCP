import { generateKeyPairSync } from "node:crypto";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { GoogleAuth } from "../../src/infrastructure/auth/google-auth.js";

describe("GoogleAuth (Web Crypto RS256)", () => {
  let testPrivateKeyPem: string;
  const testClientEmail = "test-service-account@test-project.iam.gserviceaccount.com";

  beforeAll(() => {
    // Generate a test 2048-bit RSA private key in PKCS#8 PEM format
    const { privateKey } = generateKeyPairSync("rsa", {
      modulusLength: 2048,
      publicKeyEncoding: { type: "spki", format: "pem" },
      privateKeyEncoding: { type: "pkcs8", format: "pem" },
    });
    testPrivateKeyPem = privateKey;
  });

  it("should create a well-formed 3-part RS256 JWT assertion", async () => {
    const auth = new GoogleAuth({
      clientEmail: testClientEmail,
      privateKey: testPrivateKeyPem,
    });

    const jwt = await auth.createJwtAssertion();
    const parts = jwt.split(".");
    expect(parts.length).toBe(3);

    // Decode header and payload
    const header = JSON.parse(atob(parts[0]!));
    const payload = JSON.parse(atob(parts[1]!));

    expect(header.alg).toBe("RS256");
    expect(header.typ).toBe("JWT");
    expect(payload.iss).toBe(testClientEmail);
    expect(payload.scope).toBe("https://www.googleapis.com/auth/spreadsheets");
    expect(payload.aud).toBe("https://oauth2.googleapis.com/token");
    expect(payload.exp).toBeGreaterThan(payload.iat);
  });

  it("should exchange JWT assertion for access token via mocked fetch", async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        access_token: "mock-oauth-access-token-12345",
        expires_in: 3600,
        token_type: "Bearer",
      }),
    } as unknown as Response);

    const auth = new GoogleAuth({
      clientEmail: testClientEmail,
      privateKey: testPrivateKeyPem,
      fetchFn: mockFetch as unknown as typeof fetch,
    });

    const token = await auth.getAccessToken();
    expect(token).toBe("mock-oauth-access-token-12345");
    expect(mockFetch).toHaveBeenCalledTimes(1);

    // Second call should reuse cached token without network roundtrip
    const cachedToken = await auth.getAccessToken();
    expect(cachedToken).toBe("mock-oauth-access-token-12345");
    expect(mockFetch).toHaveBeenCalledTimes(1);

    // After clearing cache, it should make a fresh request
    auth.clearCache();
    await auth.getAccessToken();
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it("should throw DomainError on OAuth endpoint error response", async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 400,
      statusText: "Bad Request",
      json: async () => ({
        error: "invalid_grant",
        error_description: "Invalid JWT signature.",
      }),
    } as unknown as Response);

    const auth = new GoogleAuth({
      clientEmail: testClientEmail,
      privateKey: testPrivateKeyPem,
      fetchFn: mockFetch as unknown as typeof fetch,
    });

    await expect(auth.getAccessToken()).rejects.toThrow("Google OAuth token exchange failed (400): Invalid JWT signature.");
  });
});
