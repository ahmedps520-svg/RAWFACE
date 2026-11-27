import { randomUUID } from "node:crypto";

export type Dialect = "postgres" | "sqlite";

export interface QueryResult<Row> {
  rows: Row[];
  rowCount: number;
}

/**
 * The SQL surface every repository function uses. Queries are written in the subset that
 * PostgreSQL and SQLite share, with `$1`-style parameters; timestamps and ids are generated in
 * JavaScript so neither `now()` nor `gen_random_uuid()` is needed.
 */
export interface Queryable {
  readonly dialect: Dialect;
  query<Row = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<QueryResult<Row>>;
}

export interface Database extends Queryable {
  /** Runs `work` atomically. On Postgres this is a normal transaction; on SQLite, BEGIN IMMEDIATE. */
  transaction<T>(work: (tx: Queryable) => Promise<T>): Promise<T>;
  /** Executes a multi-statement script (migrations). */
  exec(sql: string): Promise<void>;
  close(): Promise<void>;
}

/** Row-lock clause for read-then-write patterns. SQLite's BEGIN IMMEDIATE already serialises writers. */
export const forUpdate = (db: Queryable) => (db.dialect === "postgres" ? " FOR UPDATE" : "");

export const nowIso = () => new Date().toISOString();
export const isoAgo = (milliseconds: number) => new Date(Date.now() - milliseconds).toISOString();
export const newId = () => randomUUID();

export interface DatabaseOptions {
  url: string;
  ssl: "disable" | "require" | "no-verify";
  poolMax: number;
}

/** `sqlite:<path>` (or `sqlite::memory:`) selects SQLite; anything else is a PostgreSQL URL. */
export async function openDatabase(options: DatabaseOptions): Promise<Database> {
  if (options.url.startsWith("sqlite:")) {
    const { createSqliteDatabase } = await import("./sqlite.js");
    return createSqliteDatabase(options.url.slice("sqlite:".length));
  }
  const { createPostgresDatabase } = await import("./postgres.js");
  return createPostgresDatabase(options);
}
