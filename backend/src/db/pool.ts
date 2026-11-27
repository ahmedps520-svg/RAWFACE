import pg from "pg";
import type { AppConfig } from "../config.js";

export type Queryable = Pick<pg.Pool | pg.PoolClient, "query">;

export function createPool(config: AppConfig["database"]): pg.Pool {
  const ssl =
    config.ssl === "disable"
      ? false
      : config.ssl === "no-verify"
        ? { rejectUnauthorized: false }
        : { rejectUnauthorized: true };
  return new pg.Pool({
    connectionString: config.url,
    ssl,
    max: config.poolMax,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
  });
}

/** Runs `work` inside a transaction, committing on success and rolling back on any error. */
export async function withTransaction<T>(pool: pg.Pool, work: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}
