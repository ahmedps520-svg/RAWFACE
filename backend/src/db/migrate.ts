import path from "node:path";
import { fileURLToPath } from "node:url";
import { openDatabase, type Database } from "./database.js";
import { MIGRATIONS } from "./migrations.js";

/** Applies pending migrations for the database's dialect. Safe to run on every start. */
export async function runMigrations(db: Database, log: (message: string) => void = () => undefined): Promise<string[]> {
  await db.exec(
    db.dialect === "postgres"
      ? "CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())"
      : "CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')))",
  );
  const applied: string[] = [];
  for (const migration of MIGRATIONS[db.dialect]) {
    const done = await db.transaction(async (tx) => {
      // Serialise concurrent deploys running migrations at the same time.
      if (tx.dialect === "postgres") await tx.query("SELECT pg_advisory_xact_lock(727274)");
      const existing = await tx.query("SELECT 1 FROM schema_migrations WHERE name = $1", [migration.name]);
      if (existing.rowCount) return false;
      for (const statement of splitStatements(migration.sql)) await tx.query(statement);
      await tx.query("INSERT INTO schema_migrations (name) VALUES ($1)", [migration.name]);
      return true;
    });
    if (done) {
      applied.push(migration.name);
      log(`applied migration ${migration.name}`);
    }
  }
  return applied;
}

/** Splits a migration script on top-level semicolons (the scripts contain no semicolons in strings). */
function splitStatements(sql: string): string[] {
  return sql
    .split(/;\s*(?:\n|$)/)
    .map((statement) => statement.replace(/^\s*--.*$/gm, "").trim())
    .filter((statement) => statement.length > 0);
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error("DATABASE_URL is required");
    process.exit(1);
  }
  const ssl = (process.env.DATABASE_SSL ?? "disable") as "disable" | "require" | "no-verify";
  const db = await openDatabase({ url, ssl, poolMax: 2 });
  try {
    const applied = await runMigrations(db, (message) => console.log(message));
    console.log(applied.length ? `done (${applied.length} applied)` : "database is up to date");
  } catch (error) {
    console.error("migration failed:", error);
    process.exitCode = 1;
  } finally {
    await db.close();
  }
}
