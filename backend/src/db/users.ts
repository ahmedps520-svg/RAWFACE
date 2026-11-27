import type { Queryable } from "./pool.js";

export interface UserRow {
  id: string;
  apple_sub: string;
  apple_refresh_token_enc: string | null;
  created_at: Date;
  last_seen_at: Date;
}

export async function upsertUserByAppleSub(db: Queryable, appleSub: string): Promise<UserRow> {
  const result = await db.query<UserRow>(
    `INSERT INTO users (apple_sub) VALUES ($1)
     ON CONFLICT (apple_sub) DO UPDATE SET last_seen_at = now()
     RETURNING *`,
    [appleSub],
  );
  return result.rows[0]!;
}

export async function findUserById(db: Queryable, id: string): Promise<UserRow | null> {
  const result = await db.query<UserRow>("SELECT * FROM users WHERE id = $1", [id]);
  return result.rows[0] ?? null;
}

export async function setAppleRefreshToken(db: Queryable, userId: string, encrypted: string): Promise<void> {
  await db.query("UPDATE users SET apple_refresh_token_enc = $2 WHERE id = $1", [userId, encrypted]);
}

export async function touchUser(db: Queryable, userId: string): Promise<void> {
  await db.query("UPDATE users SET last_seen_at = now() WHERE id = $1 AND last_seen_at < now() - interval '5 minutes'", [
    userId,
  ]);
}

/** Deletes the user and, through ON DELETE CASCADE, every token, subscription and usage row. */
export async function deleteUser(db: Queryable, userId: string): Promise<boolean> {
  const result = await db.query("DELETE FROM users WHERE id = $1", [userId]);
  return (result.rowCount ?? 0) > 0;
}
