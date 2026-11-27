import { randomUUID } from "node:crypto";
import { SignJWT, jwtVerify } from "jose";
import type pg from "pg";
import { withTransaction } from "../db/pool.js";
import {
  findRefreshTokenForUpdate,
  insertRefreshToken,
  revokeRefreshToken,
  revokeRefreshTokenFamily,
} from "../db/refreshTokens.js";
import { randomToken, sha256Hex } from "../lib/crypto.js";
import { unauthorized } from "../lib/errors.js";

const ISSUER = "rawface-api";
const AUDIENCE = "rawface-ios";

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
  /** Seconds until the access token expires. */
  expiresIn: number;
}

export class TokenService {
  private readonly secret: Uint8Array;

  constructor(
    private readonly pool: pg.Pool,
    jwtSecret: string,
    private readonly accessTtlSeconds: number,
    private readonly refreshTtlDays: number,
  ) {
    this.secret = new TextEncoder().encode(jwtSecret);
  }

  async issueAccessToken(userId: string): Promise<string> {
    return new SignJWT({ typ: "access" })
      .setProtectedHeader({ alg: "HS256" })
      .setSubject(userId)
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE)
      .setIssuedAt()
      .setExpirationTime(`${this.accessTtlSeconds}s`)
      .sign(this.secret);
  }

  /** Returns the user id for a valid access token, or throws a 401. */
  async verifyAccessToken(token: string): Promise<string> {
    try {
      const { payload } = await jwtVerify(token, this.secret, {
        issuer: ISSUER,
        audience: AUDIENCE,
        algorithms: ["HS256"],
      });
      if (payload.typ !== "access" || typeof payload.sub !== "string") throw new Error("wrong token type");
      return payload.sub;
    } catch {
      throw unauthorized("Your session has expired. Please sign in again.");
    }
  }

  async issuePair(userId: string, db: pg.PoolClient | pg.Pool = this.pool, familyId: string = randomUUID()): Promise<TokenPair> {
    const refreshToken = randomToken(32);
    await insertRefreshToken(db, {
      userId,
      familyId,
      tokenHash: sha256Hex(refreshToken),
      expiresAt: new Date(Date.now() + this.refreshTtlDays * 86_400_000),
    });
    return {
      accessToken: await this.issueAccessToken(userId),
      refreshToken,
      expiresIn: this.accessTtlSeconds,
    };
  }

  /**
   * Rotates a refresh token. Presenting an already-rotated token signals theft, so the whole
   * token family is revoked and the user must sign in again.
   */
  async rotate(refreshToken: string): Promise<{ userId: string; tokens: TokenPair }> {
    const outcome = await withTransaction(this.pool, async (client) => {
      const row = await findRefreshTokenForUpdate(client, sha256Hex(refreshToken));
      if (!row) return { kind: "invalid" as const };
      if (row.revoked_at) {
        await revokeRefreshTokenFamily(client, row.family_id);
        return { kind: "reused" as const };
      }
      if (row.expires_at.getTime() <= Date.now()) return { kind: "invalid" as const };
      await revokeRefreshToken(client, row.id);
      const tokens = await this.issuePair(row.user_id, client, row.family_id);
      return { kind: "ok" as const, userId: row.user_id, tokens };
    });
    if (outcome.kind !== "ok") throw unauthorized("Your session has expired. Please sign in again.");
    return { userId: outcome.userId, tokens: outcome.tokens };
  }

  async revoke(refreshToken: string): Promise<void> {
    await withTransaction(this.pool, async (client) => {
      const row = await findRefreshTokenForUpdate(client, sha256Hex(refreshToken));
      if (row) await revokeRefreshTokenFamily(client, row.family_id);
    });
  }
}
