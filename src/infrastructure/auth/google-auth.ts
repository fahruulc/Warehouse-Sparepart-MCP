import { DomainError, ERROR_CODES } from "../../domain/errors.js";

/**
 * Encodes a string to URL-safe Base64 (base64url) without padding.
 */
function base64UrlEncode(str: string): string {
  return btoa(str).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/**
 * Encodes an ArrayBuffer or Uint8Array to URL-safe Base64 without padding.
 */
function bufferToBase64Url(buffer: ArrayBuffer | Uint8Array): string {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  let binary = "";
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return base64UrlEncode(binary);
}

/**
 * Converts a PEM-formatted PKCS#8 private key into an ArrayBuffer suitable for crypto.subtle.importKey.
 */
function pemToArrayBuffer(pem: string): ArrayBuffer {
  // Normalize escaped newlines (\n) if coming from JSON/env strings
  const normalized = pem.replace(/\\n/g, "\n");
  const cleaned = normalized
    .replace(/-----BEGIN (?:RSA )?PRIVATE KEY-----/, "")
    .replace(/-----END (?:RSA )?PRIVATE KEY-----/, "")
    .replace(/\s+/g, "");

  const binaryString = atob(cleaned);
  const len = binaryString.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binaryString.charCodeAt(i);
  }
  return bytes.buffer;
}

export interface GoogleAuthOptions {
  clientEmail: string;
  privateKey: string;
  tokenEndpoint?: string;
  fetchFn?: typeof fetch;
}

export class GoogleAuth {
  private clientEmail: string;
  private privateKey: string;
  private tokenEndpoint: string;
  private fetchFn: typeof fetch;

  private cachedToken: string | null = null;
  private tokenExpiresAt = 0;

  constructor(options: GoogleAuthOptions) {
    this.clientEmail = options.clientEmail;
    this.privateKey = options.privateKey;
    this.tokenEndpoint = options.tokenEndpoint ?? "https://oauth2.googleapis.com/token";
    this.fetchFn = options.fetchFn ?? fetch.bind(globalThis);
  }

  /**
   * Clears any cached token (e.g. for testing or when an API returns 401).
   */
  public clearCache(): void {
    this.cachedToken = null;
    this.tokenExpiresAt = 0;
  }

  /**
   * Generates a signed RS256 JWT assertion using Web Crypto API.
   */
  public async createJwtAssertion(): Promise<string> {
    const now = Math.floor(Date.now() / 1000);
    const exp = now + 3600; // 1 hour validity

    const header = {
      alg: "RS256",
      typ: "JWT",
    };

    const payload = {
      iss: this.clientEmail,
      scope: "https://www.googleapis.com/auth/spreadsheets",
      aud: this.tokenEndpoint,
      iat: now,
      exp,
    };

    const encodedHeader = bufferToBase64Url(new TextEncoder().encode(JSON.stringify(header)));
    const encodedPayload = bufferToBase64Url(new TextEncoder().encode(JSON.stringify(payload)));
    const unsignedAssertion = `${encodedHeader}.${encodedPayload}`;

    try {
      const keyBuffer = pemToArrayBuffer(this.privateKey);
      const cryptoKey = await crypto.subtle.importKey(
        "pkcs8",
        keyBuffer,
        {
          name: "RSASSA-PKCS1-v1_5",
          hash: { name: "SHA-256" },
        },
        false,
        ["sign"]
      );

      const signature = await crypto.subtle.sign(
        "RSASSA-PKCS1-v1_5",
        cryptoKey,
        new TextEncoder().encode(unsignedAssertion)
      );

      const encodedSignature = bufferToBase64Url(signature);
      return `${unsignedAssertion}.${encodedSignature}`;
    } catch (err) {
      throw new DomainError(
        ERROR_CODES.SHEETS_API_ERROR,
        `Failed to cryptographically sign Google OAuth assertion: ${err instanceof Error ? err.message : "Unknown crypto error"}`,
        false
      );
    }
  }

  /**
   * Obtains a valid Google OAuth 2.0 Access Token, using cached token if still fresh.
   */
  public async getAccessToken(): Promise<string> {
    const now = Date.now();
    // Refresh token if within 5 minutes of expiration
    if (this.cachedToken && this.tokenExpiresAt - now > 5 * 60 * 1000) {
      return this.cachedToken;
    }

    const jwtAssertion = await this.createJwtAssertion();

    const response = await this.fetchFn(this.tokenEndpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        assertion: jwtAssertion,
      }),
    });

    if (!response.ok) {
      let errorDetails = "";
      try {
        const errorJson = (await response.json()) as { error?: string; error_description?: string };
        errorDetails = errorJson.error_description || errorJson.error || response.statusText;
      } catch {
        errorDetails = response.statusText;
      }

      throw new DomainError(
        ERROR_CODES.SHEETS_API_ERROR,
        `Google OAuth token exchange failed (${response.status}): ${errorDetails}`,
        response.status >= 500
      );
    }

    const data = (await response.json()) as { access_token: string; expires_in: number };
    if (!data.access_token) {
      throw new DomainError(
        ERROR_CODES.SHEETS_API_ERROR,
        "Google OAuth response did not contain an access_token",
        false
      );
    }

    this.cachedToken = data.access_token;
    // Set expiration time based on returned expires_in (defaults to 3600s)
    this.tokenExpiresAt = now + (data.expires_in ?? 3600) * 1000;

    return this.cachedToken;
  }
}
