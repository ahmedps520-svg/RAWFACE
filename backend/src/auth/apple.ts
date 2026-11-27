import { SignJWT, createRemoteJWKSet, importPKCS8, jwtVerify, type JWTVerifyGetKey } from "jose";
import { constantTimeEqual, sha256Hex } from "../lib/crypto.js";

export const APPLE_ISSUER = "https://appleid.apple.com";
const APPLE_KEYS_URL = new URL("https://appleid.apple.com/auth/keys");
const APPLE_TOKEN_URL = "https://appleid.apple.com/auth/token";
const APPLE_REVOKE_URL = "https://appleid.apple.com/auth/revoke";

export class AppleTokenError extends Error {}

export interface VerifiedAppleIdentity {
  /** Stable, app-scoped Apple user identifier. */
  sub: string;
}

export interface AppleIdentityVerifier {
  verify(identityToken: string, rawNonce: string): Promise<VerifiedAppleIdentity>;
}

/**
 * Verifies Sign in with Apple identity tokens against Apple's published JWKS.
 * The app sends the raw nonce; Apple embeds its SHA-256 hash in the token, which
 * binds the token to this sign-in attempt and prevents replay.
 */
export function createAppleIdentityVerifier(
  bundleId: string,
  keySet: JWTVerifyGetKey = createRemoteJWKSet(APPLE_KEYS_URL, { cooldownDuration: 60_000 }),
): AppleIdentityVerifier {
  return {
    async verify(identityToken, rawNonce) {
      let payload;
      try {
        ({ payload } = await jwtVerify(identityToken, keySet, {
          issuer: APPLE_ISSUER,
          audience: bundleId,
          algorithms: ["RS256"],
          clockTolerance: 60,
        }));
      } catch (error) {
        throw new AppleTokenError(`Apple identity token rejected: ${(error as Error).message}`);
      }
      if (typeof payload.sub !== "string" || payload.sub.length === 0) {
        throw new AppleTokenError("Apple identity token has no subject.");
      }
      const tokenNonce = payload.nonce;
      if (typeof tokenNonce !== "string" || !constantTimeEqual(tokenNonce, sha256Hex(rawNonce))) {
        throw new AppleTokenError("Apple identity token nonce mismatch.");
      }
      return { sub: payload.sub };
    },
  };
}

/**
 * Talks to Apple's REST endpoints with a client secret signed by the team's Sign in with Apple key.
 * Used to obtain a refresh token at sign-in and to revoke it when the user deletes their account
 * (required by App Store Review Guideline 5.1.1(v)).
 */
export interface AppleAccountClient {
  readonly configured: boolean;
  exchangeAuthorizationCode(code: string): Promise<string | null>;
  revokeRefreshToken(refreshToken: string): Promise<void>;
}

export function createAppleAccountClient(options: {
  bundleId: string;
  teamId: string | undefined;
  keyId: string | undefined;
  privateKey: string | undefined;
  fetchImpl?: typeof fetch;
}): AppleAccountClient {
  const { bundleId, teamId, keyId, privateKey } = options;
  const fetchImpl = options.fetchImpl ?? fetch;
  if (!teamId || !keyId || !privateKey) {
    return {
      configured: false,
      async exchangeAuthorizationCode() {
        return null;
      },
      async revokeRefreshToken() {
        /* not configured: nothing to revoke */
      },
    };
  }

  let cachedSecret: { value: string; expiresAt: number } | null = null;
  async function clientSecret(): Promise<string> {
    const now = Math.floor(Date.now() / 1000);
    if (cachedSecret && cachedSecret.expiresAt - 300 > now) return cachedSecret.value;
    const key = await importPKCS8(privateKey!, "ES256");
    const expiresAt = now + 60 * 60 * 24 * 30;
    const value = await new SignJWT({})
      .setProtectedHeader({ alg: "ES256", kid: keyId! })
      .setIssuer(teamId!)
      .setIssuedAt(now)
      .setExpirationTime(expiresAt)
      .setAudience(APPLE_ISSUER)
      .setSubject(bundleId)
      .sign(key);
    cachedSecret = { value, expiresAt };
    return value;
  }

  async function post(url: string, form: Record<string, string>): Promise<Response> {
    return fetchImpl(url, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(form).toString(),
      signal: AbortSignal.timeout(10_000),
    });
  }

  return {
    configured: true,
    async exchangeAuthorizationCode(code) {
      const response = await post(APPLE_TOKEN_URL, {
        client_id: bundleId,
        client_secret: await clientSecret(),
        code,
        grant_type: "authorization_code",
      });
      if (!response.ok) {
        throw new AppleTokenError(`Apple token exchange failed with status ${response.status}`);
      }
      const body = (await response.json()) as { refresh_token?: string };
      return body.refresh_token ?? null;
    },
    async revokeRefreshToken(refreshToken) {
      const response = await post(APPLE_REVOKE_URL, {
        client_id: bundleId,
        client_secret: await clientSecret(),
        token: refreshToken,
        token_type_hint: "refresh_token",
      });
      if (!response.ok) {
        throw new AppleTokenError(`Apple token revocation failed with status ${response.status}`);
      }
    },
  };
}
