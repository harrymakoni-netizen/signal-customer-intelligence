// Alerts bell (final round): the alerts a Relationship or Branch Manager should see today, within their own
// portfolio or branch, in three groups. Everything comes from engine outputs (alerts.json, profiles.json,
// revenue.json); "read" is remembered per person and scoring date, so the badge clears until the next update.
import { fail, json, scope, type Allowed } from "./api-v1";
import { getAlerts, getDirectory, getProfiles, getRevenue } from "./engine-data";
import type { Auth } from "./security/session";
import type { SignalStore } from "./security/store";

const SHOW = 8; // customers listed per group (the count covers them all)
const seenKey = (userId: string, ds: string, asOf: string) => `alerts_seen:${userId}:${ds}:${asOf}`;
const longDate = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });

interface Item {
  pid: string;
  name: string | null;
  detail: string;
  revenue_usd: number | null;
}

export async function inbox(
  store: SignalStore,
  a: Auth,
  p: { dataset?: string; asOf?: string },
  allowed: Allowed,
): Promise<Response> {
  const sc = await scope(p);
  if (sc instanceof Response) return sc;
  const [al, prof, rev, dir] = await Promise.all([
    getAlerts(sc.dataset, sc.asOf),
    getProfiles(sc.dataset, sc.asOf),
    getRevenue(sc.dataset, sc.asOf),
    getDirectory(sc.dataset),
  ]);
  if (!al) return fail(404, "no alerts for this date (run engine build)");
  const mine = (pid: string) => !allowed || allowed(pid, dir.byPid.get(pid) ?? null);
  const name = (pid: string) => dir.byPid.get(pid)?.display_name ?? null;
  const rows = al.rows.filter((r) => mine(r.pid));

  // 1. close to going dormant: within 30 days of the customer's own threshold, soonest first
  const close = rows
    .filter((r) => r.stage === "At risk")
    .sort(
      (x, y) =>
        x.days_to_dormancy - y.days_to_dormancy ||
        (y.revenue_at_risk_usd ?? 0) - (x.revenue_at_risk_usd ?? 0),
    );
  // 2. new since the previous scoring date, most valuable first
  const fresh = rows
    .filter((r) => r.new)
    .sort((x, y) => (y.revenue_at_risk_usd ?? 0) - (x.revenue_at_risk_usd ?? 0));
  // 3. unresolved complaint or service issue on a High-tier customer
  const complaints: { pid: string; type: string; date: string; revenue: number | null }[] = [];
  for (const [pid, row] of Object.entries(prof?.byPid ?? {})) {
    if (!mine(pid)) continue;
    const m = rev?.byPid.get(pid);
    if (m?.tier !== "High") continue;
    const issue = row[3].find((x) => x[0] === "issue");
    if (issue)
      complaints.push({
        pid,
        type: String(issue[1]),
        date: String(issue[2]),
        revenue: m.estimated_revenue_usd,
      });
  }
  complaints.sort((x, y) => (y.revenue ?? 0) - (x.revenue ?? 0));

  const days = (n: number) => `${n} ${n === 1 ? "day" : "days"}`;
  const groups: {
    id: string;
    title: string;
    help: string;
    money: string;
    count: number;
    items: Item[];
  }[] = [
    {
      id: "close",
      title: "Close to going dormant",
      help: "Within 30 days of their dormancy threshold.",
      money: "at risk",
      count: close.length,
      items: close.slice(0, SHOW).map((r) => ({
        pid: r.pid,
        name: name(r.pid),
        detail: `${days(r.days_to_dormancy)} to go · silent ${days(r.days_silent)}`,
        revenue_usd: r.revenue_at_risk_usd,
      })),
    },
    {
      id: "new",
      title: "New since the last update",
      help: "Their alert stage changed since the previous scoring date.",
      money: "at risk",
      count: fresh.length,
      items: fresh.slice(0, SHOW).map((r) => ({
        pid: r.pid,
        name: name(r.pid),
        detail: `${r.stage}${r.unusual ? " · unusual for them" : ""}`,
        revenue_usd: r.revenue_at_risk_usd,
      })),
    },
    {
      id: "complaints",
      title: "Open complaints on high-value customers",
      help: "Unresolved complaint or service issue, top 10% by fee revenue.",
      money: "a year",
      count: complaints.length,
      items: complaints.slice(0, SHOW).map((c) => ({
        pid: c.pid,
        name: name(c.pid),
        detail: `Unresolved ${c.type} since ${longDate(c.date)}`,
        revenue_usd: c.revenue,
      })),
    },
  ];
  const unique = new Set([
    ...close.map((r) => r.pid),
    ...fresh.map((r) => r.pid),
    ...complaints.map((c) => c.pid),
  ]);
  const seen = !!(await store.getSetting(seenKey(a.user.id, sc.dataset, sc.asOf)));
  return json({ as_of: sc.asOf, total: unique.size, unread: seen ? 0 : unique.size, groups });
}

/** "Mark all as read": the badge clears for this person until the next scoring date. */
export async function markRead(
  store: SignalStore,
  a: Auth,
  p: { dataset?: string; asOf?: string },
): Promise<Response> {
  const sc = await scope(p);
  if (sc instanceof Response) return sc;
  await store.putSetting(seenKey(a.user.id, sc.dataset, sc.asOf), new Date().toISOString());
  return json({ ok: true });
}
