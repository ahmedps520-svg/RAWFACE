import { forUpdate, isoAgo, newId, nowIso, type Queryable } from "./database.js";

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
    `INSERT INTO refresh_tokens (id, user_id, family_id, token_hash, expires_at, created_at)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [newId(), row.userId, row.familyId, row.tokenHash, row.expiresAt.toISOString(), nowIso()],
  );
}

export async function findRefreshTokenForUpdate(db: Queryable, tokenHash: string): Promise<RefreshTokenRow | null> {
  const result = await db.query<RefreshTokenRow>(
    `SELECT * FROM refresh_tokens WHERE token_hash = $1${forUpdate(db)}`,
    [tokenHash],
  );
  return result.rows[0] ?? null;
}

export async function revokeRefreshToken(db: Queryable, id: string): Promise<void> {
  await db.query("UPDATE refresh_tokens SET revoked_at = $2 WHERE id = $1 AND revoked_at IS NULL", [id, nowIso()]);
}

export async function revokeRefreshTokenFamily(db: Queryable, familyId: string): Promise<void> {
  await db.query("UPDATE refresh_tokens SET revoked_at = $2 WHERE family_id = $1 AND revoked_at IS NULL", [
    familyId,
    nowIso(),
  ]);
}

export async function deleteExpiredRefreshTokens(db: Queryable): Promise<number> {
  const result = await db.query("DELETE FROM refresh_tokens WHERE expires_at < $1", [isoAgo(7 * 86_400_000)]);
  return result.rowCount;
}
