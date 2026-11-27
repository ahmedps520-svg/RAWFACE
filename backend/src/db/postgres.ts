import pg from "pg";
import type { Database, DatabaseOptions, Queryable, QueryResult } from "./database.js";

function wrap(client: pg.Pool | pg.PoolClient): Queryable {
  return {
    dialect: "postgres",
    async query<Row>(sql: string, params: unknown[] = []): Promise<QueryResult<Row>> {
      const result = await client.query(sql, params);
      return { rows: result.rows as Row[], rowCount: result.rowCount ?? 0 };
    },
  };
}

export function createPostgresDatabase(options: DatabaseOptions): Database {
  const ssl =
    options.ssl === "disable"
      ? false
      : options.ssl === "no-verify"
        ? { rejectUnauthorized: false }
        : { rejectUnauthorized: true };
  const pool = new pg.Pool({
    connectionString: options.url,
    ssl,
    max: options.poolMax,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
  });
  const base = wrap(pool);

  return {
    ...base,
    async transaction(work) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const result = await work(wrap(client));
        await client.query("COMMIT");
        return result;
      } catch (error) {
        await client.query("ROLLBACK").catch(() => undefined);
        throw error;
      } finally {
        client.release();
      }
    },
    async exec(sql) {
      await pool.query(sql);
    },
    async close() {
      await pool.end();
    },
  };
}
