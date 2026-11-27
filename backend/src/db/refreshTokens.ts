import type { Queryable } from "./pool.js";

export interface RefreshTokenRow {
  id: string;
  user_id: string;
  family_id: string;
  token_hash: string;
  expires_at: Date;
  revoked_at: Date | null;
}

export async function insertRefreshToken(
  db: Queryable,
  row: { userId: string; familyId: string; tokenHash: string; expiresAt: Date },
): Promise<void> {
  await db.query(
    "INSERT INTO refresh_tokens (user_id, family_id, token_hash, expires_at) VALUES ($1, $2, $3, $4)",
    [row.userId, row.familyId, row.tokenHash, row.expiresAt],
  );
}

export async function findRefreshTokenForUpdate(db: Queryable, tokenHash: string): Promise<RefreshTokenRow | null> {
  const result = await db.query<RefreshTokenRow>("SELECT * FROM refresh_tokens WHERE token_hash = $1 FOR UPDATE", [
    tokenHash,
  ]);
  return result.rows[0] ?? null;
}

export async function revokeRefreshToken(db: Queryable, id: string): Promise<void> {
  await db.query("UPDATE refresh_tokens SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL", [id]);
}

export async function revokeRefreshTokenFamily(db: Queryable, familyId: string): Promise<void> {
  await db.query("UPDATE refresh_tokens SET revoked_at = now() WHERE family_id = $1 AND revoked_at IS NULL", [
    familyId,
  ]);
}

export async function deleteExpiredRefreshTokens(db: Queryable): Promise<number> {
  const result = await db.query("DELETE FROM refresh_tokens WHERE expires_at < now() - interval '7 days'");
  return result.rowCount ?? 0;
}
