// @vitest-environment node
// Platform v3: J1 weekly plan (and later v3 features). Calls the real route functions.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import * as routes from "@/server/routes";
import { allocate } from "@/server/api-plan";
import { getWorklist, type EngineRow } from "@/server/engine-data";
import { setClockForTests } from "@/server/security/session";
import { setSignalStoreForTests } from "@/server/security/store";
import { freshStore, signedIn, testUsers } from "./helpers/auth";

const DS = { dataset: "bancabc_2026", asOf: "2026-08-01" };
beforeAll(async () => {
  await getWorklist(DS.dataset, DS.asOf);
  testUsers();
}, 120_000);
beforeEach(() => {
  freshStore();
});
afterAll(() => {
  setClockForTests();
  setSignalStoreForTests();
});

const row = (pid: string, rank: number, action: string, branch: string | null): EngineRow =>
  ({
    pid,
    rank_usd: rank,
    action,
    branch,
    risk_band: "High",
    early_warning: false,
    reason: "r",
  }) as unknown as EngineRow;

describe("J1 allocation", () => {
  it("respects capacity, keeps priority order and counts what falls below the line", () => {
    const rows = [
      row("C-00005", 5, "Help", "A"),
      row("C-00001", 1, "Help", "A"),
      row("C-00002", 2, "Sell", "A"),
      row("C-00003", 3, "Wait", "A"),
      row("C-00004", 4, "Help", "B"),
      row("C-00006", 6, "Help", null),
    ];
    const p = allocate(rows, ["Help", "Sell"], { A: 2 }, 1);
    const a = p.find((b) => b.branch === "A")!;
    expect(a.planned.map((r) => r.pid)).toEqual(["C-00001", "C-00002"]); // rank order, Wait excluded
    expect(a.below_line).toEqual({ Help: 1 });
    expect(a.help_uncovered).toBe(1);
    expect(p.find((b) => b.branch === "B")!.planned).toHaveLength(1); // default capacity 1
    expect(p.find((b) => b.branch === "Not recorded")!.planned[0]!.pid).toBe("C-00006");
    for (const b of p) expect(b.planned.length).toBeLessThanOrEqual(b.capacity);
  });
  it("on the engine worklist: every planned row is in scope, within capacity, in worklist order", async () => {
    const rm = await signedIn("rm");
    const r = await routes.plan(rm.req("/p"), DS);
    expect(r.status).toBe(200);
    const b = await r.json();
    expect(b.totals.in_scope).toBe(5963 + 1503 + 477 + 3074);
    expect(b.totals.capacity).toBe(b.branches.length * b.default_capacity_per_branch);
    for (const br of b.branches) {
      expect(br.planned.length).toBeLessThanOrEqual(br.capacity);
      const ranks = br.planned.map((x: { rank_usd: number }) => x.rank_usd);
      expect(ranks).toEqual([...ranks].sort((x: number, y: number) => x - y));
      expect(br.planned.every((x: { action: string }) => b.actions.includes(x.action))).toBe(true);
    }
    expect(b.totals.planned + b.totals.below_line).toBe(b.totals.in_scope);
    expect(b.historical_precision.k).toBeLessThanOrEqual(b.totals.capacity);
  });
  it("capacity changes: supervisors only, validated, audited, and they change the plan", async () => {
    const store = freshStore();
    const rm = await signedIn("rm");
    const body = { branch: "Harare Main", capacity: 40 };
    const post = (c: Awaited<ReturnType<typeof signedIn>>, b: unknown) =>
      routes.setCapacity(c.req("/c", { method: "POST", body: b }), { dataset: DS.dataset });
    expect((await post(rm, body)).status).toBe(403);
    const sup = await signedIn("supervisor");
    expect((await post(sup, { branch: "Harare Main", capacity: -1 })).status).toBe(400);
    expect((await post(sup, body)).status).toBe(200);
    const ev = store.listAudit({ event: "capacity_changed" });
    expect(ev).toHaveLength(1);
    expect(JSON.parse(ev[0]!.details)).toMatchObject({ branch: "Harare Main", from: 25, to: 40 });
    const p = await (await routes.plan(sup.req("/p"), DS)).json();
    expect(p.branches.find((x: { branch: string }) => x.branch === "Harare Main").capacity).toBe(
      40,
    );
    expect((await routes.plan((await signedIn("admin")).req("/p"), DS)).status).toBe(403);
  });
});

describe("J3 what would change this decision", () => {
  it("every worklist row and the customer endpoint carry the engine sentences; outcomes never leak", async () => {
    const rm = await signedIn("rm");
    const w = await (await routes.worklist(rm.req("/w?size=200"), DS)).json();
    expect(
      w.rows.every((r: { what_would_change: string[] }) => r.what_would_change.length >= 1),
    ).toBe(true);
    const c = await (await routes.customer(rm.req("/c"), { ...DS, pid: "C-06389" })).json();
    expect(c.decision.what_would_change.length).toBeGreaterThanOrEqual(1);
    // the engine's outcome column stays server-side: never in worklist rows or the decision object
    const text = JSON.stringify(w.rows) + JSON.stringify(c.decision);
    expect(text).not.toMatch(/outcome|inactive_90/);
    const inv = await (await routes.worklist(rm.req("/w?action=Investigate&size=1"), DS)).json();
    expect(inv.rows[0].what_would_change.join(" ")).toMatch(
      /restriction lifted|silent \d+ more day/,
    );
  });
});

describe("J4 threshold sandbox", () => {
  it("runs without changing the live config; four-eyes approval; approved change recorded for the next rebuild", async () => {
    const fs = await import("node:fs");
    const os = await import("node:os");
    const pathMod = await import("node:path");
    const dir = fs.mkdtempSync(pathMod.join(os.tmpdir(), "signal-sbx-"));
    const prev = process.env["SIGNAL_DATA_DIR"];
    process.env["SIGNAL_DATA_DIR"] = dir;
    try {
      const store = freshStore();
      const cfgBefore = fs.readFileSync("engine/config.yaml");
      const rm = await signedIn("rm");
      const run = (c: Awaited<ReturnType<typeof signedIn>>, b: unknown) =>
        routes.sandboxRun(c.req("/s", { method: "POST", body: b }), DS);
      expect((await run(rm, { overrides: { help_gap_excess_min: 3 } })).status).toBe(403);
      const sup = await signedIn("supervisor");
      expect((await run(sup, { overrides: { horizon_days: 30 } })).status).toBe(400);
      expect((await run(sup, { overrides: { help_gap_excess_min: 99 } })).status).toBe(400);
      expect((await run(sup, { overrides: { "risk_band_edges.Watch": 70 } })).status).toBe(400); // engine check
      const r = await run(sup, { overrides: { help_gap_excess_min: 3 } });
      expect(r.status).toBe(200);
      const res = await r.json();
      expect(res.live.actions.Help).toBe(5963);
      expect(res.sandbox.actions.Help).toBe(5401);
      const prop = await routes.proposeConfig(
        sup.req("/p", {
          method: "POST",
          body: { overrides: { help_gap_excess_min: 3 }, reason: "Fewer, stronger Help cases" },
        }),
        DS,
      );
      expect(prop.status).toBe(201);
      const { proposal } = await prop.json();
      // live config and outputs unchanged before approval
      expect(fs.readFileSync("engine/config.yaml").equals(cfgBefore)).toBe(true);
      expect(fs.existsSync(`${dir}/config/bancabc_2026.json`)).toBe(false);
      const w = await (await routes.summary(rm.req("/s"), DS)).json();
      expect(w.actions.Help).toBe(5963);
      const rev = (c: Awaited<ReturnType<typeof signedIn>>, b: unknown) =>
        routes.reviewConfig(c.req("/r", { method: "POST", body: b }), proposal.id);
      expect((await rev(sup, { decision: "approve", reason: "mine" })).status).toBe(403); // four-eyes
      const sup2 = await signedIn("supervisor2");
      expect((await rev(sup2, { decision: "approve", reason: "" })).status).toBe(400);
      const ok = await rev(sup2, { decision: "approve", reason: "Checked the sandbox counts" });
      expect(ok.status).toBe(200);
      const saved = JSON.parse(fs.readFileSync(`${dir}/config/bancabc_2026.json`, "utf8"));
      expect(saved).toMatchObject({
        proposal: proposal.id,
        engine_version: "0.2.0",
        overrides: { help_gap_excess_min: 3 },
      });
      expect(fs.readFileSync("engine/config.yaml").equals(cfgBefore)).toBe(true); // still: applied at the next rebuild
      expect((await rev(sup2, { decision: "reject", reason: "again" })).status).toBe(409);
      const ev = store.listAudit().map((e) => e.event);
      for (const e of ["sandbox_run", "config_proposed", "config_approved"])
        expect(ev).toContain(e);
    } finally {
      if (prev === undefined) delete process.env["SIGNAL_DATA_DIR"];
      else process.env["SIGNAL_DATA_DIR"] = prev;
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);
});

describe("J5 monitoring", () => {
  it("serves drift between consecutive dates to data roles only", async () => {
    const v = await signedIn("viewer");
    const r = await routes.drift(v.req("/d"), DS);
    expect(r.status).toBe(200);
    const b = await r.json();
    expect(b.meta.dataset).toBe("bancabc_2026");
    expect(b.pairs.map((p: { from: string; to: string }) => `${p.from}>${p.to}`)).toEqual([
      "2025-11-15>2026-01-31",
      "2026-01-31>2026-05-02",
      "2026-05-02>2026-08-01",
    ]);
    expect(JSON.stringify(b)).not.toMatch(/C-\d{5}/);
    expect((await routes.drift((await signedIn("admin")).req("/d"), DS)).status).toBe(403);
  });
});

describe("J6 consistency review", () => {
  it("serves suppressed rates and the personal-attributes statement to viewers and supervisors", async () => {
    const r = await routes.consistency((await signedIn("viewer")).req("/c"), DS);
    expect(r.status).toBe(200);
    const b = await r.json();
    expect(b.statement).toMatch(/gender or age are not in the SIGNAL data pipeline/);
    expect(b.by.segment.available).toBe(true);
    expect(JSON.stringify(b)).not.toMatch(/C-\d{5}/);
    for (const role of ["rm", "admin"])
      expect((await routes.consistency((await signedIn(role)).req("/c"), DS)).status).toBe(403);
  });
});
