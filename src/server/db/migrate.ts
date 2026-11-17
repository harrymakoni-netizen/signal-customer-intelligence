// Versioned SQL migrations (db/migrations/NNN_name.sql), applied in order inside one transaction under a
// Postgres advisory lock, so two instances starting together never apply a migration twice.
import type postgres from "postgres";

export interface Migration {
  version: string; // file name without .sql, e.g. "001_init"
  sql: string;
}
export const MIGRATION_LOCK = 742_619_017; // arbitrary constant shared by every SIGNAL instance

export async function migrate(sql: postgres.Sql, migrations: Migration[]): Promise<string[]> {
  const ordered = [...migrations].sort((a, b) => a.version.localeCompare(b.version));
  return sql.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(${MIGRATION_LOCK})`;
    await tx`CREATE TABLE IF NOT EXISTS schema_migrations (version text PRIMARY KEY, applied_at text NOT NULL)`;
    const done = new Set(
      (await tx`SELECT version FROM schema_migrations`).map((r) => r["version"] as string),
    );
    const applied: string[] = [];
    for (const m of ordered) {
      if (done.has(m.version)) continue;
      await tx.unsafe(m.sql);
      await tx`INSERT INTO schema_migrations (version, applied_at) VALUES (${m.version}, ${new Date().toISOString()})`;
      applied.push(m.version);
    }
    return applied;
  }) as Promise<string[]>;
}

/** Migrations read from disk (CLI and scripts): <root>/db/migrations/*.sql */
export async function migrationsFromDisk(root = process.cwd()): Promise<Migration[]> {
  const fs = await import("node:fs");
  const path = await import("node:path");
  const dir = path.join(root, "db", "migrations");
  return fs
    .readdirSync(dir)
    .filter((f) => /^\d{3}_[a-z0-9_]+\.sql$/.test(f))
    .map((f) => ({
      version: f.replace(/\.sql$/, ""),
      sql: fs.readFileSync(path.join(dir, f), "utf8"),
    }));
}
