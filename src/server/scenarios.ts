// Demo scenarios (final round): four story customers on a synthetic dataset, each chosen from the engine's
// own output by a fixed rule (config/demo_scenarios.json), within the viewer's portfolio. Nothing is invented:
// the customer, action, reasons and next step are the engine's.
import cfgJson from "../../config/demo_scenarios.json";
import { fail, json, meta, nextStepText, profileFacts, scope, type Allowed } from "./api-v1";
import {
  getAlerts,
  getDirectory,
  getIndex,
  getOffers,
  getProfiles,
  getRevenue,
  getWorklist,
} from "./engine-data";

interface Match {
  rule_id?: string;
  reason?: string;
  actions?: string[];
  prefer_product?: string;
  next_step?: string[];
  channel?: string;
  stage?: string; // the customer's alert stage
  days_silent?: [number, number]; // inclusive range
  no_stage?: boolean; // no alert at all
  no_issue?: boolean; // no unresolved complaint or service issue
  offer?: boolean; // at least one suggested (not held back) product offer
  rank?: "lost" | "revenue"; // order by revenue lost, or by estimated revenue (default)
}
const cfg = cfgJson as {
  note: string;
  scenarios: { id: string; title: string; story: string; match: Match }[];
};

export async function scenarios(
  p: { dataset?: string; asOf?: string },
  allowed: Allowed,
): Promise<Response> {
  const sc = await scope(p);
  if (sc instanceof Response) return sc;
  const ds = (await getIndex()).datasets.find((d) => d.name === sc.dataset);
  if (!ds?.engineering_test_only)
    return json({
      meta: await meta(sc.dataset, sc.asOf),
      available: false,
      message: "Demo scenarios use the synthetic demo bank. Press “Load demo bank” to see them.",
      scenarios: [],
    });
  const [w, prof, rev, dir, al, offers] = await Promise.all([
    getWorklist(sc.dataset, sc.asOf),
    getProfiles(sc.dataset, sc.asOf),
    getRevenue(sc.dataset, sc.asOf),
    getDirectory(sc.dataset),
    getAlerts(sc.dataset, sc.asOf),
    getOffers(sc.dataset, sc.asOf),
  ]);
  if (!w || !prof) return fail(404, "no engine output for this date (run engine build)");
  const rows = new Map(w.rows.map((r) => [r.pid, r]));
  // everyone on the worklist plus everyone with an alert (a dormant customer is not on the worklist)
  const pids = [...new Set([...rows.keys(), ...(al?.byPid.keys() ?? [])])].filter(
    (pid) => !allowed || allowed(pid, dir.byPid.get(pid) ?? null),
  );
  const money = (pid: string) => rev?.byPid.get(pid);
  const used = new Set<string>();
  const out = [];
  for (const s of cfg.scenarios) {
    const m = s.match;
    const needsRow = !!(m.rule_id || m.actions || m.reason || m.next_step);
    const hits = pids.filter((pid) => {
      if (used.has(pid)) return false;
      const r = rows.get(pid);
      const pr = prof.byPid[pid];
      const a = al?.byPid.get(pid);
      if (needsRow && (!r || !pr)) return false;
      if (m.rule_id && r?.rule_id !== m.rule_id) return false;
      if (m.actions && (!r || !m.actions.includes(r.action))) return false;
      if (m.reason && !pr?.[3].some((x) => x[0] === m.reason)) return false;
      if (m.next_step) {
        const step = pr?.[4] ?? ["none"];
        if (!m.next_step.includes(String(step[0]))) return false;
        if (m.channel && prof.channels[Number(step[1])] !== m.channel) return false;
      }
      if (m.stage && a?.stage !== m.stage) return false;
      if (m.no_stage && a) return false;
      if (
        m.days_silent &&
        (!a || a.days_silent < m.days_silent[0] || a.days_silent > m.days_silent[1])
      )
        return false;
      if (m.no_issue && pr?.[3].some((x) => x[0] === "issue")) return false;
      if (m.offer && !(offers?.byPid[pid]?.[0].length ?? 0)) return false;
      if (m.rank === "lost" && !(money(pid)?.revenue_lost_usd ?? 0)) return false;
      return true;
    });
    const score = (pid: string, product: string | null) =>
      (m.prefer_product && product === m.prefer_product ? 1e12 : 0) +
      (m.rank === "lost"
        ? (money(pid)?.revenue_lost_usd ?? 0)
        : (money(pid)?.estimated_revenue_usd ?? 0));
    hits.sort(
      (a, b) =>
        score(b, rows.get(b)?.suggested_product ?? null) -
          score(a, rows.get(a)?.suggested_product ?? null) || a.localeCompare(b),
    );
    const pid0 = hits[0];
    const r = pid0 ? (rows.get(pid0) ?? null) : null;
    if (!pid0) {
      out.push({ id: s.id, title: s.title, story: s.story, customer: null });
      continue;
    }
    used.add(pid0);
    const facts = await profileFacts(
      sc.dataset,
      sc.asOf,
      pid0,
      r?.action === "Sell" ? (r.suggested_product ?? null) : null,
    );
    const top = offers?.byPid[pid0]?.[0][0];
    out.push({
      id: s.id,
      title: s.title,
      story: s.story,
      customer: {
        pid: pid0,
        display_name: dir.byPid.get(pid0)?.display_name ?? null,
        branch: dir.byPid.get(pid0)?.branch ?? r?.branch ?? null,
        // a dormant customer is not on the worklist: there is no action to take, only a win-back conversation
        action: r?.action ?? null,
        reason:
          r?.reason ??
          (al?.byPid.get(pid0)?.stage === "Dormant"
            ? "Crossed their dormancy threshold; not on the worklist."
            : ""),
        next_step: r
          ? (facts?.next_step.text ?? nextStepText(undefined, []))
          : top && !al?.byPid.get(pid0)
            ? nextStepText(["propose", offers?.products[Number(top[0])] ?? ""], [])
            : "Already dormant, so not on the worklist. Open the profile to see what was lost.",
        reasons: (facts?.reasons ?? []).map((x) => x.text),
        estimated_revenue_usd: money(pid0)?.estimated_revenue_usd ?? null,
        revenue_lost_usd: money(pid0)?.revenue_lost_usd ?? null,
        stage: al?.byPid.get(pid0)?.stage ?? null,
        days_silent: al?.byPid.get(pid0)?.days_silent ?? null,
        // an offer is only shown for a customer with no alert: someone who has gone quiet is checked in with first
        top_offer: top && !al?.byPid.get(pid0) ? (offers?.products[Number(top[0])] ?? null) : null,
      },
    });
  }
  return json({
    meta: await meta(sc.dataset, sc.asOf),
    available: true,
    note: cfg.note,
    scenarios: out,
  });
}
