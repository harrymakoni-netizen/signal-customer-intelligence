// Decision store: SQLite (node:sqlite, data/decisions.db) for the local demo; in-memory otherwise.
// No cloud database. In memory mode the UI shows "Demo mode: decisions are not saved".
import type { DecisionRecord } from "./types";

export type NewDecision = Omit<DecisionRecord, "id" | "ts">;

export interface DecisionStore {
  readonly mode: "sqlite" | "memory";
  add(d: NewDecision): DecisionRecord;
  list(opts?: { pid?: string | undefined; limit?: number | undefined }): DecisionRecord[];
  close(): void;
}

export class MemoryStore implements DecisionStore {
  readonly mode = "memory" as const;
  private rows: DecisionRecord[] = [];
  add(d: NewDecision): DecisionRecord {
    const r = { ...d, id: this.rows.length + 1, ts: new Date().toISOString() };
    this.rows.push(r);
    return r;
  }
  list({
    pid,
    limit,
  }: { pid?: string | undefined; limit?: number | undefined } = {}): DecisionRecord[] {
    const r = this.rows.filter((x) => !pid || x.pid === pid).sort((a, b) => b.id - a.id);
    return limit ? r.slice(0, limit) : r;
  }
  close() {}
}

type Db = {
  exec(sql: string): void;
  prepare(sql: string): {
    run(...a: unknown[]): { lastInsertRowid: number | bigint };
    all(...a: unknown[]): unknown[];
  };
  close(): void;
};

export class SqliteStore implements DecisionStore {
  readonly mode = "sqlite" as const;
  constructor(private db: Db) {
    db.exec(`CREATE TABLE IF NOT EXISTS decisions (
      id INTEGER PRIMARY KEY AUTOINCREMENT, ts TEXT NOT NULL, pid TEXT NOT NULL, action_shown TEXT NOT NULL,
      decision TEXT NOT NULL, reason TEXT NOT NULL, staff_name TEXT NOT NULL, rule_id TEXT NOT NULL,
      engine_version TEXT NOT NULL)`);
  }
  static async open(path: string): Promise<SqliteStore> {
    const fs = await import("node:fs");
    const p = await import("node:path");
    fs.mkdirSync(p.dirname(path), { recursive: true });
    const spec = "node:sqlite"; // resolved at runtime; absent on edge runtimes (then memory mode is used)
    const { DatabaseSync } = (await import(/* @vite-ignore */ spec)) as {
      DatabaseSync: new (f: string) => Db;
    };
    return new SqliteStore(new DatabaseSync(path));
  }
  add(d: NewDecision): DecisionRecord {
    const ts = new Date().toISOString();
    const r = this.db
      .prepare(
        "INSERT INTO decisions (ts, pid, action_shown, decision, reason, staff_name, rule_id, engine_version) VALUES (?,?,?,?,?,?,?,?)",
      )
      .run(
        ts,
        d.pid,
        d.action_shown,
        d.decision,
        d.reason,
        d.staff_name,
        d.rule_id,
        d.engine_version,
      );
    return { ...d, id: Number(r.lastInsertRowid), ts };
  }
  list({
    pid,
    limit,
  }: { pid?: string | undefined; limit?: number | undefined } = {}): DecisionRecord[] {
    const sql = `SELECT * FROM decisions ${pid ? "WHERE pid = ?" : ""} ORDER BY id DESC ${limit ? "LIMIT ?" : ""}`;
    const args = [...(pid ? [pid] : []), ...(limit ? [limit] : [])];
    return this.db.prepare(sql).all(...args) as DecisionRecord[];
  }
  close() {
    this.db.close();
  }
}

let store: Promise<DecisionStore> | undefined;

/** SIGNAL_DECISION_STORE=sqlite|memory overrides; default: memory on Vercel/serverless, SQLite locally. */
export function decisionStore(): Promise<DecisionStore> {
  store ??= (async () => {
    const want =
      process.env["SIGNAL_DECISION_STORE"] ?? (process.env["VERCEL"] ? "memory" : "sqlite");
    if (want === "sqlite") {
      try {
        return await SqliteStore.open(process.env["SIGNAL_DECISION_DB"] ?? "data/decisions.db");
      } catch (e) {
        console.warn("SQLite unavailable; using in-memory decision store (demo mode)", e);
      }
    }
    return new MemoryStore();
  })();
  return store;
}

export function resetDecisionStoreForTests(s?: DecisionStore) {
  store = s ? Promise.resolve(s) : undefined;
}
