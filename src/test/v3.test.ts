// @vitest-environment node
// Platform v3: J1 weekly plan (and later v3 features). Calls the real route functions.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import * as routes from "@/server/routes";
import { allocate } from "@/server/api-plan";
import { getIndex, getWorklist, type EngineRow } from "@/server/engine-data";
import { setClockForTests } from "@/server/security/session";
import { setSignalStoreForTests } from "@/server/security/store";
import { runPython } from "@/server/upload";
import { closeTestStores, freshStore, signedIn, testUsers } from "./helpers/auth";

const DS = { dataset: "demo_bank", asOf: "2026-07-31" };
beforeAll(async () => {
  await getWorklist(DS.dataset, DS.asOf);
  testUsers();
}, 120_000);
beforeEach(async () => {
  await freshStore();
});
afterAll(async () => {
  setClockForTests();
  setSignalStoreForTests();
  await closeTestStores();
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
    expect(b.totals.in_scope).toBe((await getWorklist(DS.dataset, DS.asOf))!.rows.filter((r) => r.action !== "Wait").length);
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
    const store = await freshStore();
    const rm = await signedIn("rm");
    const body = { branch: "Harare Main", capacity: 40 };
    const post = (c: Awaited<ReturnType<typeof signedIn>>, b: unknown) =>
      routes.setCapacity(c.req("/c", { method: "POST", body: b }), { dataset: DS.dataset });
    expect((await post(rm, body)).status).toBe(403);
    const sup = await signedIn("supervisor");
    expect((await post(sup, { branch: "Harare Main", capacity: -1 })).status).toBe(400);
    expect((await post(sup, body)).status).toBe(200);
    const ev = await store.listAudit({ event: "capacity_changed" });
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
    const c = await (await routes.customer(rm.req("/c"), { ...DS, pid: w.rows[0].pid })).json();
    expect(c.decision.what_would_change.length).toBeGreaterThanOrEqual(1);
    // the engine's outcome column stays server-side: never in worklist rows or the decision object
    const text = JSON.stringify(w.rows) + JSON.stringify(c.decision);
    expect(text).not.toMatch(/outcome|inactive_90/);
    const inv = await (await routes.worklist(rm.req("/w?action=Investigate&size=1"), DS)).json();
    expect(inv.rows[0].what_would_change.join(" ")).toMatch(
      /restriction lifted|silent \d+ more day/,
    );
  }, 30_000); // decodes and serialises the full worklist
});

describe("J4 threshold sandbox", () => {
  it("runs without changing the live config; four-eyes approval; approved change recorded for the next rebuild", async () => {
    const dir = mkdtempSync(join(tmpdir(), "signal-sbx-"));
    const prev = process.env["SIGNAL_DATA_DIR"];
    process.env["SIGNAL_DATA_DIR"] = dir;
    try {
      const dataset = "up_sandbox_synthetic";
      const datasetDir = join(dir, "datasets");
      const yaml = join(datasetDir, `${dataset}.yaml`);
      const approvedConfig = join(dir, "config", `${dataset}.json`);
      // Use the normal uploaded dataset path so raw inputs, cache and engine outputs stay in this temp directory.
      mkdirSync(datasetDir);
      writeFileSync(
        yaml,
        readFileSync("datasets/synthetic_alt.yaml", "utf8").replace(
          /^name: synthetic_alt$/m,
          `name: ${dataset}`,
        ),
      );
      execFileSync(
        ".venv/bin/python",
        [
          "scripts/gen_synthetic_alt.py",
          "--out",
          join(dir, "uploads", "synthetic_alt"),
          "--customers",
          "500",
        ],
        { timeout: 30_000 },
      );
      const ingest = await runPython(["ingest", "--dataset", yaml]);
      expect(ingest.code, ingest.stderr || ingest.stdout).toBe(0);
      const build = await runPython(["build", "--dataset", yaml, "--out", join(dir, "engine")]);
      expect(build.code, build.stderr || build.stdout).toBe(0);
      const entry = (await getIndex()).datasets.find((d) => d.name === dataset);
      expect(entry).toBeDefined();
      const scope = { dataset, asOf: entry!.default_as_of };

      const store = await freshStore();
      const cfgBefore = readFileSync("engine/config.yaml");
      const rm = await signedIn("rm");
      const run = (c: Awaited<ReturnType<typeof signedIn>>, b: unknown) =>
        routes.sandboxRun(c.req("/s", { method: "POST", body: b }), scope);
      const before = await routes.summary(rm.req("/s"), scope);
      expect(before.status).toBe(200);
      const liveSummary = await before.json();
      expect((await run(rm, { overrides: { help_gap_excess_min: 3 } })).status).toBe(403);
      const sup = await signedIn("supervisor");
      expect((await run(sup, { overrides: { horizon_days: 30 } })).status).toBe(400);
      expect((await run(sup, { overrides: { help_gap_excess_min: 99 } })).status).toBe(400);
      const invalidEdges = await run(sup, { overrides: { "risk_band_edges.Watch": 70 } });
      expect(invalidEdges.status).toBe(400);
      expect((await invalidEdges.json()).error).toMatch(/risk-band edges must increase/);
      const r = await run(sup, { overrides: { help_gap_excess_min: 3 } });
      expect(r.status).toBe(200);
      const res = await r.json();
      expect(res.live.actions).toEqual(liveSummary.actions);
      expect(res.sandbox.actions.Help).toBeLessThan(liveSummary.actions.Help);
      const prop = await routes.proposeConfig(
        sup.req("/p", {
          method: "POST",
          body: { overrides: { help_gap_excess_min: 3 }, reason: "Fewer, stronger Help cases" },
        }),
        scope,
      );
      expect(prop.status).toBe(201);
      const { proposal } = await prop.json();
      // live config and outputs unchanged before approval
      expect(readFileSync("engine/config.yaml").equals(cfgBefore)).toBe(true);
      expect(existsSync(approvedConfig)).toBe(false);
      const w = await (await routes.summary(rm.req("/s"), scope)).json();
      expect(w.actions).toEqual(liveSummary.actions);
      const rev = (c: Awaited<ReturnType<typeof signedIn>>, b: unknown) =>
        routes.reviewConfig(c.req("/r", { method: "POST", body: b }), proposal.id);
      expect((await rev(sup, { decision: "approve", reason: "mine" })).status).toBe(403); // four-eyes
      const sup2 = await signedIn("supervisor2");
      expect((await rev(sup2, { decision: "approve", reason: "" })).status).toBe(400);
      const ok = await rev(sup2, { decision: "approve", reason: "Checked the sandbox counts" });
      expect(ok.status).toBe(200);
      const saved = JSON.parse(readFileSync(approvedConfig, "utf8"));
      expect(saved).toMatchObject({
        proposal: proposal.id,
        engine_version: liveSummary.meta.engine_version,
        overrides: { help_gap_excess_min: 3 },
      });
      expect(readFileSync("engine/config.yaml").equals(cfgBefore)).toBe(true); // applied at the next rebuild
      expect((await rev(sup2, { decision: "reject", reason: "again" })).status).toBe(409);
      const ev = (await store.listAudit()).map((e) => e.event);
      for (const e of ["sandbox_run", "config_proposed", "config_approved"])
        expect(ev).toContain(e);
    } finally {
      if (prev === undefined) delete process.env["SIGNAL_DATA_DIR"];
      else process.env["SIGNAL_DATA_DIR"] = prev;
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);
});

describe("J5 monitoring", () => {
  it("serves drift between consecutive dates to data roles and the IT Administrator (aggregates, data health)", async () => {
    const v = await signedIn("viewer");
    const r = await routes.drift(v.req("/d"), DS);
    expect(r.status).toBe(200);
    const b = await r.json();
    expect(b.meta.dataset).toBe("demo_bank");
    expect(b.pairs.map((p: { from: string; to: string }) => `${p.from}>${p.to}`)).toEqual([
      "2026-01-30>2026-05-01",
      "2026-05-01>2026-07-31",
    ]);
    expect(JSON.stringify(b)).not.toMatch(/C-\d{5}/);
    expect((await routes.drift((await signedIn("admin")).req("/d"), DS)).status).toBe(200);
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

describe("J2 built-in pilot", () => {
  it("seeded, reproducible assignment; holdout hidden from worklist and plan; audited; stop restores", async () => {
    const { isHoldout } = await import("@/server/api-pilot");
    expect(isHoldout("abcd", "C-00001", 0.2)).toBe(isHoldout("abcd", "C-00001", 0.2));
    const w = await getWorklist(DS.dataset, DS.asOf);
    const scope = w!.rows.filter((r) => r.action !== "Wait");
    const share =
      scope.filter((r) => isHoldout("0123456789abcdef", r.pid, 0.2)).length / scope.length;
    expect(Math.abs(share - 0.2)).toBeLessThan(0.02);

    const store = await freshStore();
    const rm = await signedIn("rm");
    const start = (c: Awaited<ReturnType<typeof signedIn>>, b: unknown) =>
      routes.startPilot(c.req("/p", { method: "POST", body: b }), DS);
    expect((await start(rm, { actions: ["Help"] })).status).toBe(403);
    const sup = await signedIn("supervisor");
    expect((await start(sup, { actions: ["Help"], holdout_share: 0.9 })).status).toBe(400);
    const r = await start(sup, { actions: ["Help", "Sell"], holdout_share: 0.2 });
    expect(r.status).toBe(201);
    const { pilot } = await r.json();
    expect(pilot.assigned.treatment + pilot.assigned.holdout).toBe(w!.rows.filter((r) => r.action === "Help" || r.action === "Sell").length);
    expect((await start(sup, { actions: ["Help"] })).status).toBe(409);
    const help = await (await routes.worklist(rm.req("/w?action=Help&size=200"), DS)).json();
    const holdHelp = w!.rows.filter(
      (x) => x.action === "Help" && isHoldout(pilot.seed, x.pid, 0.2),
    );
    expect(help.total).toBe(w!.rows.filter((r) => r.action === "Help").length - holdHelp.length);
    expect(help.rows.some((x: { pid: string }) => holdHelp.some((h) => h.pid === x.pid))).toBe(
      false,
    );
    const svc = await (
      await routes.worklist(rm.req("/w?action=Service%20first&size=1"), DS)
    ).json();
    expect(svc.total).toBe(w!.rows.filter((r) => r.action === "Service first").length); // out of scope: unchanged
    const plan = await (await routes.plan(rm.req("/p"), DS)).json();
    expect(plan.totals.in_scope).toBe(scope.length - pilot.assigned.holdout);
    const ev = await store.listAudit({ event: "pilot_started" });
    expect(JSON.parse(ev[0]!.details).seed).toBe(pilot.seed);
    const dash = await (await routes.pilots(rm.req("/d"), DS)).json();
    expect(dash.pilots[0].measures.retained_activity_90d).toBeNull(); // nothing invented
    expect(dash.pilots[0].measures.retained_note).toMatch(/No outcome is available yet/);
    expect((await routes.stopPilot(sup.req("/s", { method: "POST" }), DS)).status).toBe(200);
    expect((await (await routes.worklist(rm.req("/w?action=Help&size=1"), DS)).json()).total).toBe(
      w!.rows.filter((r) => r.action === "Help").length,
    );
  });
  it("historical replay is labelled a mechanics demonstration and computed from recorded outcomes", async () => {
    const { REPLAY_LABEL, isHoldout } = await import("@/server/api-pilot");
    const sup = await signedIn("supervisor");
    const r = await routes.replayPilot(
      sup.req("/r", {
        method: "POST",
        body: {
          actions: ["Help", "Service first", "Sell", "Investigate"],
          holdout_share: 0.2,
          seed: "5eed",
        },
      }),
      DS,
    );
    expect(r.status).toBe(200);
    const b = await r.json();
    expect(b.label).toBe(REPLAY_LABEL);
    expect(b.assigned_at).toBe("2026-01-30");
    // recompute independently from the engine's recorded outcomes at the train date
    const tw = await getWorklist(DS.dataset, "2026-01-30");
    let tn = 0,
      tk = 0,
      hn = 0,
      hk = 0;
    for (const x of tw!.rows) {
      if (x.action === "Wait") continue;
      const o = tw!.outcomes.get(x.pid);
      if (o == null) continue;
      if (isHoldout("5eed", x.pid, 0.2)) {
        hn++;
        hk += o === 0 ? 1 : 0;
      } else {
        tn++;
        tk += o === 0 ? 1 : 0;
      }
    }
    expect(b.treatment).toEqual({ n: tn, k: tk });
    expect(b.holdout).toEqual({ n: hn, k: hk });
    expect(b.retained_activity_90d.ci95[0]).toBeLessThan(b.retained_activity_90d.difference);
    expect(
      (
        await routes.replayPilot(
          (await signedIn("rm")).req("/r", { method: "POST", body: { actions: ["Help"] } }),
          DS,
        )
      ).status,
    ).toBe(403);
  }, 60_000);
});

describe("Stage I modules", () => {
  it("synthetic alternate dataset: modules OFF with reasons, win-back descriptive; synthetic_rich: original features ON, labelled", async () => {
    const v = await signedIn("rm");
    const b = await (await routes.modules(v.req("/m"), { dataset: "synthetic_alt", asOf: "2025-10-02" })).json();
    const st = Object.fromEntries(
      b.modules.map((m: { id: string; enabled: boolean }) => [m.id, m.enabled]),
    );
    expect(st).toEqual({
      winback: true,
      onboarding: false,
      recurring: false,
      fee_tax: false,
      balance: false,
      channel_shift: false,
      merchant_lapse: false,
    });
    expect(b.winback.mode).toBe("descriptive");
    expect(b.winback.note).toMatch(/Too few returns/);
    expect(b.label).toMatch(/Engineering test dataset/);
    const { getIndex } = await import("@/server/engine-data");
    const rich = (await getIndex()).datasets.find((d) => d.name === "synthetic_rich")!;
    const r = await (
      await routes.modules(v.req("/m"), { dataset: "synthetic_rich", asOf: rich.default_as_of })
    ).json();
    expect(Object.fromEntries(r.modules.map((m: { id: string; enabled: boolean }) => [m.id, m.enabled])))
      .toEqual({
        winback: true, onboarding: true, recurring: true, fee_tax: true, balance: true,
        channel_shift: false, merchant_lapse: false,
      });
    expect(r.label).toBe("Engineering test dataset: proves the module works, not that it predicts");
    expect(r.winback.mode).toBe("predictive");
    // drawer evidence for a synthetic customer with evidence
    const c = await (
      await routes.customer(v.req("/c"), {
        dataset: "synthetic_rich",
        asOf: rich.default_as_of,
        pid: r.winback.rows[0].pid,
      })
    ).json();
    expect(c.module_evidence.join(" ")).toMatch(/Win-back track: position 1/);
    expect((await routes.modules((await signedIn("admin")).req("/m"), DS)).status).toBe(403);
  }, 60_000);
});
