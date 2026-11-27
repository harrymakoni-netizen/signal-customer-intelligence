// Demo scenarios (final round): four story customers on a synthetic dataset, each chosen from the engine's
// own output by a fixed rule (config/demo_scenarios.json), within the viewer's portfolio. Nothing is invented:
// the customer, action, reasons and next step are the engine's.
import cfgJson from "../../config/demo_scenarios.json";
import { fail, json, meta, nextStepText, profileFacts, scope, type Allowed } from "./api-v1";
import { getDirectory, getIndex, getProfiles, getRevenue, getWorklist } from "./engine-data";

interface Match {
  rule_id?: string;
  reason?: string;
  actions?: string[];
  prefer_product?: string;
  next_step?: string[];
  channel?: string;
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
  const [w, prof, rev, dir] = await Promise.all([
    getWorklist(sc.dataset, sc.asOf),
    getProfiles(sc.dataset, sc.asOf),
    getRevenue(sc.dataset, sc.asOf),
    getDirectory(sc.dataset),
  ]);
  if (!w || !prof) return fail(404, "no engine output for this date (run engine build)");
  const value = (pid: string) => rev?.byPid.get(pid)?.estimated_revenue_usd ?? 0;
  const mine = w.rows.filter((r) => !allowed || allowed(r.pid, dir.byPid.get(r.pid) ?? null));
  const used = new Set<string>();
  const out = [];
  for (const s of cfg.scenarios) {
    const m = s.match;
    const hits = mine.filter((r) => {
      if (used.has(r.pid)) return false;
      const pr = prof.byPid[r.pid];
      if (!pr) return false;
      if (m.rule_id && r.rule_id !== m.rule_id) return false;
      if (m.actions && !m.actions.includes(r.action)) return false;
      if (m.reason && !pr[3].some((x) => x[0] === m.reason)) return false;
      if (m.next_step) {
        const step = pr[4] ?? ["none"];
        if (!m.next_step.includes(String(step[0]))) return false;
        if (m.channel && prof.channels[Number(step[1])] !== m.channel) return false;
      }
      return true;
    });
    const rank = (pid: string, product: string | null) =>
      (m.prefer_product && product === m.prefer_product ? 1e12 : 0) + value(pid);
    hits.sort(
      (a, b) =>
        rank(b.pid, b.suggested_product) - rank(a.pid, a.suggested_product) ||
        a.pid.localeCompare(b.pid),
    );
    const r = hits[0];
    if (!r) {
      out.push({ id: s.id, title: s.title, story: s.story, customer: null });
      continue;
    }
    used.add(r.pid);
    const facts = await profileFacts(
      sc.dataset,
      sc.asOf,
      r.pid,
      r.action === "Sell" ? (r.suggested_product ?? null) : null,
    );
    out.push({
      id: s.id,
      title: s.title,
      story: s.story,
      customer: {
        pid: r.pid,
        display_name: dir.byPid.get(r.pid)?.display_name ?? null,
        branch: dir.byPid.get(r.pid)?.branch ?? r.branch,
        action: r.action,
        reason: r.reason,
        next_step: facts?.next_step.text ?? nextStepText(undefined, []),
        reasons: (facts?.reasons ?? []).map((x) => x.text),
        estimated_revenue_usd: rev?.byPid.get(r.pid)?.estimated_revenue_usd ?? null,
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
