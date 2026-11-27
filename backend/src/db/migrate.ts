import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type pg from "pg";
import { createPool, withTransaction } from "./pool.js";

const here = path.dirname(fileURLToPath(import.meta.url));
// Works from both src/db (tsx) and dist/db (compiled): migrations live at the package root.
const MIGRATIONS_DIR = path.resolve(here, "..", "..", "migrations");

export async function runMigrations(pool: pg.Pool, log: (message: string) => void = () => undefined): Promise<string[]> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      name TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `);
  const files = (await readdir(MIGRATIONS_DIR)).filter((file) => file.endsWith(".sql")).sort();
  const applied = new Set(
    (await pool.query<{ name: string }>("SELECT name FROM schema_migrations")).rows.map((row) => row.name),
  );
  const newlyApplied: string[] = [];
  for (const file of files) {
    if (applied.has(file)) continue;
    const sql = await readFile(path.join(MIGRATIONS_DIR, file), "utf8");
    await withTransaction(pool, async (client) => {
      // Serialize concurrent deploys running migrations at the same time.
      await client.query("SELECT pg_advisory_xact_lock(727274)");
      const already = await client.query("SELECT 1 FROM schema_migrations WHERE name = $1", [file]);
      if (already.rowCount) return;
      await client.query(sql);
      await client.query("INSERT INTO schema_migrations (name) VALUES ($1)", [file]);
    });
    newlyApplied.push(file);
    log(`applied migration ${file}`);
  }
  return newlyApplied;
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error("DATABASE_URL is required");
    process.exit(1);
  }
  const ssl = (process.env.DATABASE_SSL ?? "disable") as "disable" | "require" | "no-verify";
  const pool = createPool({ url, ssl, poolMax: 2 });
  runMigrations(pool, (message) => console.log(message))
    .then((applied) => {
      console.log(applied.length ? `done (${applied.length} applied)` : "database is up to date");
    })
    .catch((error: unknown) => {
      console.error("migration failed:", error);
      process.exitCode = 1;
    })
    .finally(() => pool.end());
}
