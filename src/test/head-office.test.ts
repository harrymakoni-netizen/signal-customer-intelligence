// @vitest-environment node
// Head Office role (executive): aggregates only. Existing SQLite databases are upgraded to accept the role.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

import { SqliteSignalStore } from "@/server/security/store";
import { allowedFor, scopeLabel } from "@/server/scope";

const dir = mkdtempSync(join(tmpdir(), "signal-ho-"));
afterAll(() => {});

describe("Head Office role", () => {
  it("an old SQLite database (four roles only) is upgraded and keeps its users", async () => {
    const path = join(dir, "old.db");
    const { DatabaseSync } = (await import("node:sqlite")) as unknown as {
      DatabaseSync: new (p: string) => { exec(s: string): void; close(): void };
    };
    const old = new DatabaseSync(path);
    old.exec(`CREATE TABLE users (
      id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE, display_name TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('viewer','rm','supervisor','admin')), salt TEXT NOT NULL, hash TEXT NOT NULL,
      active INTEGER NOT NULL DEFAULT 1, failures INTEGER NOT NULL DEFAULT 0, locked_until TEXT, created_at TEXT NOT NULL);
      INSERT INTO users VALUES ('u1','old.admin','Old Admin','admin','s','h',1,0,NULL,'2026-01-01T00:00:00Z');`);
    old.close();
    const s = await SqliteSignalStore.open(path);
    expect((await s.findUser("old.admin"))?.role).toBe("admin");
    await s.createUser({
      username: "ho",
      display_name: "Head Office",
      role: "executive",
      salt: "s",
      hash: "h",
    });
    expect((await s.findUser("ho"))?.role).toBe("executive");
    await s.close();
  });

  it("sees no customer and is labelled as the whole bank", () => {
    const allowed = allowedFor("executive", { branch: null, officer: null })!;
    expect(allowed({ branch: "Harare Main" })).toBe(false);
    expect(scopeLabel("executive", { branch: null, officer: null })).toBe("Whole bank");
  });
});
