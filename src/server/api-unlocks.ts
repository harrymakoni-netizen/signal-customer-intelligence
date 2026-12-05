// Data unlocks API: module cards + summary for the selected dataset and date, previews of what each module
// produces (from the engineering-test dataset, always stamped), and the data request (CSV / printable HTML).
// No customer data leaves through these routes except pseudonym-free aggregates.
import * as v1 from "./api-v1";
import { getIndex, getIntake, getModules, isKnown } from "./engine-data";
import { asFeature, classify, requestRows, ROADMAP_NOT_BUILT, summarize, type CapabilitiesPayload, type UnlockCard } from "./unlocks";

const { json, fail } = v1;
type Scope = { dataset?: string; asOf?: string };

export const PREVIEW_DATASET = "synthetic_rich";
export const PREVIEW_STAMP = "Engineering-test data, not evidence of performance";
/** Who the data request is addressed to (generic for test and uploaded datasets). */
const DATA_OWNERS: Record<string, string> = {};

const fmt = (n: number) => n.toLocaleString("en-US");

async function cardsFor(ds: string, asOf: string) {
  const [m, intake, idx] = await Promise.all([getModules(ds, asOf), getIntake(ds), getIndex()]);
  if (!m) return null;
  const mapping = (intake?.["mapping"] ?? {}) as {
    transaction_columns?: { canonical: string }[];
    customer_columns?: { canonical: string }[];
  };
  const mapped = new Set(
    [...(mapping.transaction_columns ?? []), ...(mapping.customer_columns ?? [])].map(
      (c) => c.canonical,
    ),
  );
  // Win-back has its own track under Next actions, so Data unlocks lists only the modules that need extra data
  const cards = classify(m.modules, mapped).filter((c) => c.id !== "winback");
  const info = idx.datasets.find((d) => d.name === ds);
  return { m, cards, summary: summarize(cards), engineering: !!info?.engineering_test_only };
}

/** Dataset-wide feature status. Project only safe fields, including numeric counts protected at source. */
export async function capabilities(p: Scope, exactCounts: boolean) {
  const sc = await v1.scope(p);
  if (sc instanceof Response) return sc;
  const c = await cardsFor(sc.dataset, sc.asOf);
  if (!c) return fail(404, "Module status is unavailable for this date.");
  const counts = new Map(c.m.modules.map((m) => [m.id, m.customer_count]));
  const features = c.cards.map((card) => {
    const n = counts.get(card.id);
    return asFeature(card, n == null ? null : exactCounts ? { value: n, suppressed: false } : v1.mgmtCell(n));
  });
  return json({
    dataset: sc.dataset,
    as_of: sc.asOf,
    synthetic: c.engineering,
    active: c.summary.active,
    total: c.summary.total,
    features,
  } satisfies CapabilitiesPayload);
}

/** What each module produces, from the engineering-test dataset (aggregates and engine status lines only). */
async function previews(): Promise<Record<string, string[]> | null> {
  const idx = await getIndex();
  const d = idx.datasets.find((x) => x.name === PREVIEW_DATASET);
  if (!d) return null;
  const m = await getModules(d.name, d.default_as_of);
  if (!m) return null;
  const count = (prefix: string) =>
    Object.values(m.evidence).filter((lines) => lines.some((l) => l.startsWith(prefix))).length;
  const status = Object.fromEntries(m.modules.map((x) => [x.id, x.detail]));
  return {
    onboarding: [
      `${fmt(m.onboarding.recent)} recently onboarded customers get an onboarding check-in instead of a plain Wait`,
    ],
    recurring: [
      status["recurring"] ?? "",
      `${fmt(count("Recurring payment missed"))} customers carry a "recurring payment missed" evidence line`,
    ].filter(Boolean),
    fee_tax: [
      status["fee_tax"] ?? "",
      "Each gets fees and taxes as a share of 90-day activity, with the change vs the prior 90 days",
    ].filter(Boolean),
    balance: [
      status["balance"] ?? "",
      `${fmt(count("Sustained balance drawdown"))} customers show a sustained balance drawdown`,
    ].filter(Boolean),
  };
}

export async function unlocks(p: Scope) {
  if (!p.dataset || !p.asOf || !(await isKnown(p.dataset, p.asOf)))
    return fail(404, "unknown dataset or scoring date");
  const c = await cardsFor(p.dataset, p.asOf);
  if (!c) return fail(404, "no module report for this date (run engine build)");
  const pv = await previews();
  return json({
    dataset: p.dataset,
    as_of: p.asOf,
    owner: DATA_OWNERS[p.dataset] ?? null,
    engineering_test_only: c.engineering,
    stamp: PREVIEW_STAMP,
    summary: c.summary,
    cards: c.cards,
    preview: pv ? { dataset: PREVIEW_DATASET, stamp: PREVIEW_STAMP, by_module: pv } : null,
    roadmap_not_built: ROADMAP_NOT_BUILT,
  });
}

const csvCell = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
const esc = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!,
  );

async function request(p: Scope) {
  if (!p.dataset || !p.asOf || !(await isKnown(p.dataset, p.asOf)))
    return fail(404, "unknown dataset or scoring date");
  const c = await cardsFor(p.dataset, p.asOf);
  if (!c) return fail(404, "no module report for this date (run engine build)");
  return { ...c, rows: requestRows(c.cards), owner: DATA_OWNERS[p.dataset] ?? "the data provider" };
}

export async function requestCsv(p: Scope) {
  const r = await request(p);
  if (r instanceof Response) return r;
  const head = [
    "module",
    "blocker",
    "fields",
    "data needed",
    "why (engine check)",
    "business question",
  ];
  const lines = [head.join(",")];
  for (const x of r.rows)
    lines.push(
      [x.module, x.kind, x.fields, x.fix, x.why + (r.engineering ? " (synthetic data)" : ""), x.question]
        .map(csvCell).join(","),
    );
  return new Response(lines.join("\n") + "\n", {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="signal-data-request-${p.dataset}.csv"`,
    },
  });
}

export async function requestHtml(p: Scope) {
  const r = await request(p);
  if (r instanceof Response) return r;
  const rows = r.rows
    .map(
      (x) => `<tr><td><b>${esc(x.module)}</b><br><span class="k">${esc(x.kind)}</span></td>
<td>${esc(x.fix)}${x.fields ? `<br><code>${esc(x.fields)}</code>` : ""}</td>
<td>${esc(x.why)}</td><td>${esc(x.question)}</td></tr>`,
    )
    .join("\n");
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Data request to ${esc(r.owner)} · SIGNAL</title>
<style>
body{font:13px/1.45 system-ui,-apple-system,Segoe UI,sans-serif;color:#111;max-width:960px;margin:24px auto;padding:0 16px}
h1{font-size:20px;margin:0 0 4px}p{margin:6px 0}table{border-collapse:collapse;width:100%;margin-top:12px}
th,td{border:1px solid #ccc;padding:6px 8px;vertical-align:top;text-align:left}th{background:#f3f4f6;font-size:12px}
code{font-size:12px;background:#f3f4f6;padding:0 3px}.k{color:#555;font-size:12px}.muted{color:#555}
.noprint{margin:12px 0}@media print{.noprint{display:none}body{margin:0}}
</style></head><body>
<h1>Data request to ${esc(r.owner)}</h1>
<p class="muted">From SIGNAL · dataset <code>${esc(p.dataset!)}</code> at ${esc(p.asOf!)} · ${esc(r.summary.text)}</p>
<p>The fields and data fixes below would switch on SIGNAL modules that are already built and tested. This request contains no customer data.</p>
${r.engineering ? `<p><b>Note:</b> this request illustrates requirements using synthetic data.</p>` : ""}
<p class="noprint"><button onclick="window.print()">Print or save as PDF</button></p>
${r.rows.length ? `<table><thead><tr><th>Module</th><th>Data needed</th><th>Why (SIGNAL's check on this extract)</th><th>Business question it answers</th></tr></thead><tbody>${rows}</tbody></table>` : "<p><b>Nothing to request:</b> every module is active on this dataset.</p>"}
</body></html>`;
  return new Response(html, { headers: { "content-type": "text/html; charset=utf-8" } });
}

export type { UnlockCard };
