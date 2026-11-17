// The migration files bundled into the server build (Vercel functions have no db/ folder on disk).
import type { Migration } from "./migrate";

const files = import.meta.glob("../../../db/migrations/*.sql", {
  query: "?raw",
  import: "default",
  eager: true,
});

export function bundledMigrations(): Migration[] {
  return Object.entries(files).map(([p, sql]) => ({
    version: p
      .split("/")
      .pop()!
      .replace(/\.sql$/, ""),
    sql: sql as string,
  }));
}
