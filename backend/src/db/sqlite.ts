import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import type { Database, Queryable, QueryResult } from "./database.js";

/**
 * SQLite adapter on Node's built-in `node:sqlite` (used when the API runs as a ForgeBase function).
 *
 * node:sqlite is synchronous and a worker holds one connection, so every statement and every
 * transaction runs through a FIFO queue: a request's transaction can never interleave with another
 * request's statements. BEGIN IMMEDIATE plus busy_timeout serialises writers across processes.
 */

const RETURNS_ROWS = /^\s*(select|with|pragma|values)\b|\breturning\b/i;

function toSqlValue(value: unknown): SQLInputValue {
  if (value === undefined || value === null) return null;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "boolean") return value ? 1 : 0;
  if (typeof value === "number" || typeof value === "string" || typeof value === "bigint") return value;
  if (value instanceof Uint8Array) return value;
  return JSON.stringify(value);
}

/** Timestamps are stored as ISO 8601 text; hand them back as Date objects, like node-postgres does. */
function fromRow(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row)) {
    out[key] = typeof value === "string" && (key.endsWith("_at") || key === "oldest") ? new Date(value) : value;
  }
  return out;
}

/** `$1`-style placeholders become SQLite's numbered `?1` placeholders (same positional binding). */
const translate = (sql: string) => sql.replace(/\$(\d+)/g, "?$1");

export function createSqliteDatabase(path: string): Database {
  const db = new DatabaseSync(path === "" ? ":memory:" : path);
  db.exec("PRAGMA busy_timeout = 8000");
  db.exec("PRAGMA foreign_keys = ON");
  if (path !== ":memory:" && path !== "") db.exec("PRAGMA journal_mode = WAL");

  const run = <Row>(sql: string, params: unknown[]): QueryResult<Row> => {
    const statement = db.prepare(translate(sql));
    const values = params.map(toSqlValue);
    if (RETURNS_ROWS.test(sql)) {
      const rows = statement.all(...values).map((row) => fromRow(row as Record<string, unknown>)) as Row[];
      return { rows, rowCount: rows.length };
    }
    const result = statement.run(...values);
    return { rows: [], rowCount: Number(result.changes) };
  };

  // FIFO queue: each job starts only after the previous one (and its transaction) has finished.
  let tail: Promise<unknown> = Promise.resolve();
  function enqueue<T>(job: () => Promise<T> | T): Promise<T> {
    const next = tail.then(job, job);
    tail = next.catch(() => undefined);
    return next;
  }

  const direct: Queryable = {
    dialect: "sqlite",
    async query<Row>(sql: string, params: unknown[] = []) {
      return run<Row>(sql, params);
    },
  };

  return {
    dialect: "sqlite",
    query<Row>(sql: string, params: unknown[] = []) {
      return enqueue(() => run<Row>(sql, params));
    },
    transaction(work) {
      return enqueue(async () => {
        db.exec("BEGIN IMMEDIATE");
        try {
          const result = await work(direct);
          db.exec("COMMIT");
          return result;
        } catch (error) {
          try {
            db.exec("ROLLBACK");
          } catch {
            /* already rolled back */
          }
          throw error;
        }
      });
    },
    exec(sql) {
      return enqueue(() => {
        db.exec(sql);
      });
    },
    async close() {
      await enqueue(() => db.close());
    },
  };
}
