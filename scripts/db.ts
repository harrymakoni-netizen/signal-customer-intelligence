// SIGNAL Postgres maintenance (application data only; engine outputs stay as files).
//   npm run db:migrate                     apply pending db/migrations/*.sql to $DATABASE_URL (under a lock)
//   npm run db:copy-sqlite-to-postgres [-- --from data/signal.db]
//       copies users, decisions, the audit trail, revoked sessions and settings from a local SQLite file
//       into $DATABASE_URL. Idempotent: rows that already exist (same id / username / key) are skipped,
//       so running it twice changes nothing. Login failure counters are not copied (they reset).
// The connection string is read from the environment and never printed.
import { migrate, migrationsFromDisk } from "../src/server/db/migrate.ts";
import { pgOptions } from "../src/server/security/store-postgres.ts";
import { dbPath } from "../src/server/security/store.ts";
import postgres from "postgres";

const argv = process.argv.slice(2);
const cmd = argv[0];
const flag = (name: string) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? (argv[i + 1] ?? "") : undefined;
};

function connect() {
  const url = process.env["DATABASE_URL"];
  if (!url) throw new Error("set DATABASE_URL (the Postgres connection string) first");
  return postgres(url, { ...pgOptions(url), max: 2 });
}

type Row = Record<string, unknown>;

async function copy(from: string) {
  const fs = await import("node:fs");
  if (!fs.existsSync(from)) throw new Error(`no SQLite file at ${from}`);
  const spec = "node:sqlite";
  const { DatabaseSync } = (await import(spec)) as {
    DatabaseSync: new (
      p: string,
      o?: { readOnly?: boolean },
    ) => {
      prepare: (q: string) => { all: () => Row[] };
      close: () => void;
    };
  };
  const lite = new DatabaseSync(from, { readOnly: true });
  const all = (q: string) => {
    try {
      return lite.prepare(q).all();
    } catch {
      return []; // table missing in an older file
    }
  };
  const users = all("SELECT * FROM users ORDER BY id");
  const decisions = all("SELECT * FROM decisions ORDER BY id");
  const audit = all("SELECT * FROM audit_events ORDER BY id");
  const revoked = all("SELECT * FROM revoked_sessions");
  const settings = all("SELECT * FROM settings");
  lite.close();

  const sql = connect();
  const counts: Record<string, [number, number]> = {};
  try {
    await migrate(sql, await migrationsFromDisk());
    await sql.begin(async (tx) => {
      // Insert each row unless it is already there. A row that exists with the same key but different
      // content is a collision (the database is in use for something else): stop and roll back everything.
      const ins = async (
        table: string,
        rows: Row[],
        cols: string[],
        conflict: string,
        same: string[], // fields that identify the same row (mutable fields such as status may differ)
      ) => {
        let added = 0;
        for (const r of rows) {
          const v: Row = {};
          for (const c of cols) v[c] = r[c] ?? null;
          const res =
            await tx`INSERT INTO ${tx(table)} ${tx(v, cols)} ON CONFLICT (${tx(conflict)}) DO NOTHING RETURNING 1`;
          if (res.length) {
            added += 1;
            continue;
          }
          const [cur] =
            await tx`SELECT * FROM ${tx(table)} WHERE ${tx(conflict)} = ${v[conflict] as string}`;
          const match = cur && same.every((c) => String(cur[c] ?? "") === String(v[c] ?? ""));
          if (!match)
            throw new Error(
              `${table}: a different row with ${conflict} = ${String(v[conflict])} already exists in Postgres; nothing was copied`,
            );
        }
        counts[table] = [rows.length, added];
      };
      await ins(
        "users",
        users.map((u) => ({ ...u, id: String(u["id"]), active: Number(u["active"]) === 1 })),
        ["id", "username", "display_name", "role", "salt", "hash", "active", "created_at"],
        "username",
        ["id", "username"],
      );
      const dcols = [
        "id",
        "ts",
        "dataset",
        "as_of",
        "pid",
        "action_shown",
        "decision",
        "reason",
        "user_id",
        "username",
        "display_name",
        "role",
        "rule_id",
        "engine_version",
        "status",
        "reviewed_by",
        "reviewed_name",
        "reviewed_at",
        "review_reason",
        "outreach_text",
      ];
      await ins(
        "decisions",
        decisions.map((d) => ({
          ...d,
          user_id: String(d["user_id"]),
          reviewed_by: d["reviewed_by"] == null ? null : String(d["reviewed_by"]),
        })),
        dcols,
        "id",
        ["id", "ts", "pid", "username", "decision"],
      );
      await ins(
        "audit_events",
        audit.map((e) => ({ ...e, user_id: e["user_id"] == null ? null : String(e["user_id"]) })),
        ["id", "ts", "user_id", "username", "role", "ip_hash", "event", "pid", "details"],
        "id",
        ["id", "ts", "user_id", "username", "role", "ip_hash", "event", "pid", "details"],
      );
      await ins("revoked_sessions", revoked, ["sid", "revoked_at"], "sid", ["sid"]);
      // settings already in Postgres are newer than the SQLite copy: keep them
      await ins("settings", settings, ["key", "value", "updated_at"], "key", ["key"]);
      // keep the id sequences ahead of the copied ids
      for (const t of ["decisions", "audit_events"])
        await tx.unsafe(
          `SELECT setval(pg_get_serial_sequence('${t}', 'id'), GREATEST((SELECT COALESCE(MAX(id), 0) FROM ${t}), 1), (SELECT COUNT(*) > 0 FROM ${t}))`,
        );
    });
  } finally {
    await sql.end();
  }
  for (const [t, [seen, added]] of Object.entries(counts))
    console.log(`${t}: ${seen} in SQLite, ${added} copied, ${seen - added} already present`);
}

async function main() {
  if (cmd === "migrate") {
    const sql = connect();
    try {
      const applied = await migrate(sql, await migrationsFromDisk());
      console.log(applied.length ? `applied: ${applied.join(", ")}` : "database is up to date");
    } finally {
      await sql.end();
    }
  } else if (cmd === "copy-sqlite-to-postgres") {
    await copy(flag("from") ?? (process.env["SIGNAL_DATA_DIR"] ? dbPath() : "data/signal.db"));
  } else throw new Error("commands: migrate | copy-sqlite-to-postgres");
}

main().catch((e) => {
  console.error(`error: ${(e as Error).message}`);
  process.exit(1);
});
