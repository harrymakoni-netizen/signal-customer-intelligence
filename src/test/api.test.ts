// @vitest-environment node
// Stage 5: API endpoints (happy paths + validation failures) and decision-store persistence.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  exportDecisionsCsv,
  getCustomer,
  getDecisions,
  getSummary,
  getWorklist,
  postDecision,
} from "@/server/api";
import { MemoryStore, SqliteStore, resetDecisionStoreForTests } from "@/server/decision-store";
import { getTimelines, getWorklist as loadWorklist } from "@/server/engine-data";

const req = (q = "") => new Request(`http://local/api${q}`);
const post = (body: unknown) =>
  new Request("http://local/api/decisions", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
const ok = { pid: "C-06389", action_shown: "Help", decision: "approve", staff_name: "Analyst A" };

// The engine worklist is 24 MB: load it once, outside the per-test timeout.
beforeAll(async () => {
  await loadWorklist("bancabc_2026", "2026-08-01");
  await getTimelines("bancabc_2026");
}, 120_000);
beforeEach(() => resetDecisionStoreForTests(new MemoryStore()));

describe("GET /api/worklist", () => {
  it("pages, filters and orders", async () => {
    const r = await getWorklist(req("/worklist?size=5"));
    expect(r.status).toBe(200);
    const b = await r.json();
    expect(b.total).toBe(19596);
    expect(b.rows).toHaveLength(5);
    expect(b.rows[0].pid).toBe("C-06389");
    expect(b.rows[0].gates.length).toBe(9);
    const sell = await (await getWorklist(req("/worklist?action=Sell&size=200"))).json();
    expect(sell.total).toBe(477);
    expect(sell.rows.every((x: { action: string }) => x.action === "Sell")).toBe(true);
    const svc = await (await getWorklist(req("/worklist?action=Service%20first"))).json();
    expect(svc.total).toBe(1503);
    const raw = await (await getWorklist(req("/worklist?order=raw&size=1"))).json();
    expect(raw.rows[0].rank_raw).toBe(1);
    const ew = await (await getWorklist(req("/worklist?early_warning=true&size=1"))).json();
    expect(ew.total).toBe(513);
    const seg = await (
      await getWorklist(req("/worklist?segment=SME&risk_band=High&page=1&size=3"))
    ).json();
    expect(
      seg.rows.every(
        (x: { segment: string; risk_band: string }) =>
          x.segment === "SME" && x.risk_band === "High",
      ),
    ).toBe(true);
  });
  it("searches by pseudonym", async () => {
    const b = await (await getWorklist(req("/worklist?q=C-06389"))).json();
    expect(b.total).toBe(1);
    expect(b.rows[0].pid).toBe("C-06389");
    expect((await getWorklist(req("/worklist?q=DROP%20TABLE"))).status).toBe(400);
  });
  it("rejects bad queries", async () => {
    expect((await getWorklist(req("/worklist?action=Nope"))).status).toBe(400);
    expect((await getWorklist(req("/worklist?size=999"))).status).toBe(400);
    expect((await getWorklist(req("/worklist?order=sideways"))).status).toBe(400);
    expect((await getWorklist(req("/worklist?unknown=1"))).status).toBe(400);
  });
});

describe("GET /api/customer/:pid", () => {
  it("returns trace and timeline", async () => {
    const r = await getCustomer("C-06389");
    expect(r.status).toBe(200);
    const b = await r.json();
    expect(b.decision.rule_id).toBe("HELP_GAP");
    expect(b.timeline.length).toBeGreaterThan(0);
    // Stage A: timeline rows also carry the qualifying and after-test-cutoff flags.
    expect(Object.keys(b.timeline[0]).sort()).toEqual([
      "after_test_cutoff",
      "amount_native",
      "channel",
      "currency",
      "date",
      "qualifying",
      "rate",
      "type",
      "usd",
    ]);
  });
  it("404 for an unknown pid, 400 for malformed pids", async () => {
    expect((await getCustomer("C-99999")).status).toBe(404); // v1 answers for any customer in the outputs; unknown pid -> 404
    expect((await getCustomer("06389")).status).toBe(400);
    expect((await getCustomer("C-063A9")).status).toBe(400); // malformed: letter inside the number
  });
});

describe("GET /api/summary", () => {
  it("returns engine counts and the store mode", async () => {
    const b = await (await getSummary()).json();
    expect(b.actions).toEqual({
      Help: 5963,
      "Service first": 1503,
      Sell: 477,
      Investigate: 0,
      Wait: 11653,
    });
    expect(b.decision_store).toBe("memory");
  });
});

describe("POST /api/decisions", () => {
  it("stores with server timestamp, rule_id and engine version", async () => {
    const r = await postDecision(post(ok));
    expect(r.status).toBe(201);
    const { decision } = await r.json();
    expect(decision).toMatchObject({
      pid: "C-06389",
      decision: "approve",
      rule_id: "HELP_GAP",
      engine_version: "0.2.0",
    });
    expect(Date.parse(decision.ts)).not.toBeNaN();
    const list = await (await getDecisions(req("/decisions?pid=C-06389"))).json();
    expect(list.decisions).toHaveLength(1);
  });
  it("requires a reason for reject and defer", async () => {
    expect((await postDecision(post({ ...ok, decision: "reject" }))).status).toBe(400);
    expect((await postDecision(post({ ...ok, decision: "defer", reason: "   " }))).status).toBe(
      400,
    );
    expect(
      (await postDecision(post({ ...ok, decision: "defer", reason: "Waiting for RM call" })))
        .status,
    ).toBe(201);
  });
  it("rejects invalid input", async () => {
    expect((await postDecision(post({ ...ok, pid: "C-99999" }))).status).toBe(404); // valid format, unknown
    expect((await postDecision(post({ ...ok, pid: "bob" }))).status).toBe(400);
    expect((await postDecision(post({ ...ok, decision: "maybe" }))).status).toBe(400);
    expect((await postDecision(post({ ...ok, staff_name: "" }))).status).toBe(400);
    expect((await postDecision(post({ ...ok, reason: "x".repeat(501) }))).status).toBe(400);
    expect((await postDecision(post({ ...ok, extra: 1 }))).status).toBe(400);
    expect((await postDecision(post({ ...ok, action_shown: "Sell" }))).status).toBe(409);
    expect((await postDecision(post("not json"))).status).toBe(400);
  });
});

describe("GET /api/decisions and export.csv", () => {
  it("lists with limit and exports CSV safely", async () => {
    await postDecision(post(ok));
    await postDecision(post({ ...ok, decision: "reject", reason: "=HYPERLINK(1)" }));
    const b = await (await getDecisions(req("/decisions?limit=1"))).json();
    expect(b.decisions).toHaveLength(1);
    expect(b.decisions[0].decision).toBe("reject"); // newest first
    const csv = await (await exportDecisionsCsv()).text();
    expect(csv.split("\n")[1]).toBe(
      "id,ts,pid,action_shown,decision,reason,staff_name,rule_id,engine_version",
    );
    expect(csv).toContain(`"'=HYPERLINK(1)"`); // formula neutralised
  });
  it("rejects bad queries", async () => {
    expect((await getDecisions(req("/decisions?limit=0"))).status).toBe(400);
    expect((await getDecisions(req("/decisions?pid=x"))).status).toBe(400);
  });
});

describe("SQLite decision store", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "signal-db-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  it("persists across server restarts", async () => {
    const file = path.join(dir, "decisions.db");
    const a = await SqliteStore.open(file);
    a.add({
      pid: "C-06389",
      action_shown: "Help",
      decision: "approve",
      reason: "",
      staff_name: "A",
      rule_id: "HELP_GAP",
      engine_version: "0.2.0",
    });
    a.close(); // "restart"
    const b = await SqliteStore.open(file);
    const rows = b.list();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ pid: "C-06389", decision: "approve", rule_id: "HELP_GAP" });
    resetDecisionStoreForTests(b);
    expect((await (await getSummary()).json()).decision_store).toBe("sqlite");
    b.close();
  });
});
