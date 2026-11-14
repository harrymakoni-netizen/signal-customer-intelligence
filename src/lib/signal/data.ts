// Deterministic synthetic dataset for the SIGNAL design demo. Nothing here is real BancABC data.
export const CURRENCIES = ["USD", "EUR", "GBP", "ZAR", "ZWG"] as const;
export type Ccy = (typeof CURRENCIES)[number];
/** Synthetic example rates, native units per 1 USD. USD = native / rate. */
export const RATES: Record<Ccy, number> = { USD: 1, EUR: 0.92, GBP: 0.79, ZAR: 18.4, ZWG: 26.8 };
export const RATE_DATE = "30 Oct 2026";
export const CUTOFF = 302; // day index of 30 Oct 2026 (1 Jan 2026 = 0)
export const SEED = 20261030;

const DAY0 = Date.UTC(2026, 0, 1);
export const fmtDay = (d: number) =>
  new Date(DAY0 + d * 864e5).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });

function mulberry32(a: number) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function hash(s: string) { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return (h >>> 0) / 4294967296; }

export type TxType = "Card purchase" | "Transfer in" | "Transfer out" | "Cash deposit" | "Cash withdrawal" | "Reversal";
export interface Txn { id: string; day: number; type: TxType; currency: string; native: number; rate: number | null; usd: number | null; excluded?: string }
export const BRANCHES = ["Harare Central", "Borrowdale", "Bulawayo", "Gweru", "Mutare", "Masvingo"] as const;
export const SEGMENTS = ["Retail", "Premier", "SME", "Corporate"] as const;
export interface Customer {
  id: string; branch: string; segment: string; currency: Ccy; txns: Txn[];
  rawValue: number; usdValue: number; rawRank: number; usdRank: number; tier: "High" | "Medium" | "Low";
}

function gen(): Customer[] {
  const r = mulberry32(SEED);
  const norm = () => { const u = Math.max(r(), 1e-9), v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
  const wpick = <T,>(items: readonly T[], w: number[]) => { let x = r() * w.reduce((a, b) => a + b, 0); for (let i = 0; i < items.length; i++) { x -= w[i]!; if (x <= 0) return items[i]!; } return items[items.length - 1]!; };
  const base: Record<string, number> = { Retail: 180, Premier: 900, SME: 1400, Corporate: 5200 };
  const types: TxType[] = ["Card purchase", "Transfer in", "Transfer out", "Cash deposit", "Cash withdrawal"];
  const out: Customer[] = [];
  for (let i = 0; i < 640; i++) {
    const id = `C-${12000 + i * 7 + Math.floor(r() * 7)}`;
    const currency = wpick(CURRENCIES, [40, 9, 8, 18, 25]);
    const segment = wpick(SEGMENTS, [50, 20, 20, 10]);
    const branch = BRANCHES[Math.floor(r() * BRANCHES.length)]!;
    const baseUsd = base[segment]! * Math.exp(norm() * 0.6);
    const sparse = r() < 0.07;
    const gap = sparse ? 25 + r() * 40 : 2 + Math.pow(r(), 1.5) * 35;
    const cv = 0.15 + r() * 0.5;
    const silentFrom = r() < 0.3 ? 40 + Math.floor(r() * 262) : Infinity;
    let days: number[] = [];
    let t = Math.floor(r() * 40);
    while (t <= CUTOFF && t < silentFrom) { days.push(t); t += Math.max(1, Math.round(gap * (1 + cv * norm()))); }
    if (sparse) days = days.slice(-(1 + Math.floor(r() * 3)));
    const txns: Txn[] = days.map((d, j) => {
      const rev = r() < 0.04;
      const native = Math.round(baseUsd * Math.exp(norm() * 0.5) * RATES[currency] * (rev ? -0.3 : 1) * 100) / 100;
      return { id: `${id}-T${j + 1}`, day: d, type: rev ? "Reversal" : types[Math.floor(r() * types.length)]!, currency, native, rate: RATES[currency], usd: native / RATES[currency] };
    });
    out.push({ id, branch, segment, currency, txns, rawValue: 0, usdValue: 0, rawRank: 0, usdRank: 0, tier: "Low" });
  }
  // One intentional data-quality exception: a row in a currency with no example rate.
  const ex = out[37]!;
  const last = ex.txns[ex.txns.length - 1]?.day ?? 200;
  ex.txns.push({ id: `${ex.id}-T${ex.txns.length + 1}`, day: Math.min(CUTOFF, last + 3), type: "Transfer in", currency: "MZN", native: 48250, rate: null, usd: null, excluded: "No example rate for MZN — excluded from USD conversion" });
  ex.txns.sort((a, b) => a.day - b.day);

  for (const c of out) {
    c.rawValue = c.txns.reduce((s, x) => s + x.native, 0);
    c.usdValue = c.txns.reduce((s, x) => s + (x.usd ?? 0), 0);
  }
  [...out].sort((a, b) => b.rawValue - a.rawValue || a.id.localeCompare(b.id)).forEach((c, i) => (c.rawRank = i + 1));
  [...out].sort((a, b) => b.usdValue - a.usdValue || a.id.localeCompare(b.id)).forEach((c, i) => {
    c.usdRank = i + 1; c.tier = i < out.length * 0.2 ? "High" : i < out.length * 0.6 ? "Medium" : "Low";
  });
  return out;
}

export const CUSTOMERS = gen();
export const BY_ID = new Map(CUSTOMERS.map((c) => [c.id, c]));
export const BY_RAW = [...CUSTOMERS].sort((a, b) => a.rawRank - b.rawRank);
export const BY_USD = [...CUSTOMERS].sort((a, b) => a.usdRank - b.usdRank);
export const ALL_TXNS = CUSTOMERS.flatMap((c) => c.txns);
export const FX_EXCEPTIONS = ALL_TXNS.filter((t) => t.rate === null);

export function topK(k: number) {
  const raw = BY_RAW.slice(0, k), usd = BY_USD.slice(0, k);
  const rawSet = new Set(raw.map((c) => c.id)), usdSet = new Set(usd.map((c) => c.id));
  const common = raw.filter((c) => usdSet.has(c.id)).length;
  const mix = (list: Customer[]) => CURRENCIES.map((ccy) => ({ ccy, pct: (list.filter((c) => c.currency === ccy).length / list.length) * 100 }));
  return { raw, usd, rawSet, usdSet, common, replacedPct: ((k - common) / k) * 100, rawMix: mix(raw), usdMix: mix(usd) };
}
export function slopeSet(k: number, selected?: string | null) {
  const { rawSet, usdSet } = topK(k);
  const pool = CUSTOMERS.filter((c) => rawSet.has(c.id) || usdSet.has(c.id));
  const byMove = [...pool].sort((a, b) => Math.abs(b.rawRank - b.usdRank) - Math.abs(a.rawRank - a.usdRank) || a.id.localeCompare(b.id));
  const chosen = byMove.slice(0, 9);
  const stable = [...pool].filter((c) => !chosen.includes(c)).sort((a, b) => a.usdRank - b.usdRank).slice(0, 3);
  const set = [...chosen, ...stable];
  const sel = selected ? pool.find((c) => c.id === selected) : undefined;
  if (sel && !set.includes(sel)) set[set.length - 1] = sel;
  return set;
}
/** Featured journey customer: the biggest upward mover into the default top 20. */
export const FEATURED_ID = BY_USD.slice(0, 20).filter((c) => c.rawRank > 20).sort((a, b) => b.rawRank - b.usdRank - (a.rawRank - a.usdRank))[0]?.id ?? BY_USD[0]!.id;

// ---------- Rhythm ----------
export type Evidence = "Adequate" | "Limited" | "Insufficient";
export interface Rhythm {
  events: number[]; count: number; last: number | null; first: number | null; recency: number | null;
  median: number | null; sd: number | null; cv: number | null; evidence: Evidence; model: number | null; windowStart: number;
}
export function rhythmAt(c: Customer, s: number): Rhythm {
  const windowStart = Math.max(0, s - 180);
  const events = c.txns.filter((t) => t.type !== "Reversal" && t.day <= s && t.day >= windowStart).map((t) => t.day);
  const uniq = [...new Set(events)].sort((a, b) => a - b);
  const count = uniq.length;
  const gaps = uniq.slice(1).map((d, i) => d - uniq[i]!);
  const sorted = [...gaps].sort((a, b) => a - b);
  const median = gaps.length ? (sorted.length % 2 ? sorted[(sorted.length - 1) / 2]! : (sorted[sorted.length / 2 - 1]! + sorted[sorted.length / 2]!) / 2) : null;
  const mean = gaps.length ? gaps.reduce((a, b) => a + b, 0) / gaps.length : 0;
  const sd = gaps.length > 1 ? Math.sqrt(gaps.reduce((a, g) => a + (g - mean) ** 2, 0) / (gaps.length - 1)) : null;
  const cv = sd !== null && mean ? sd / mean : null;
  const last = count ? uniq[count - 1]! : null;
  const recency = last === null ? null : s - last;
  const evidence: Evidence = count < 4 ? "Insufficient" : count >= 8 && (cv ?? 1) < 0.7 ? "Adequate" : "Limited";
  let model: number | null = null;
  if (evidence !== "Insufficient" && median && recency !== null) {
    const ratio = recency / Math.max(1, median);
    const z = 1.3 * (ratio - 2) + (hash(c.id + s) - 0.5) * 1.8 + (cv ?? 0.5) * 0.4;
    model = Math.min(0.98, Math.max(0.02, 1 / (1 + Math.exp(-z))));
  }
  return { events: uniq, count, last, first: count ? uniq[0]! : null, recency, median, sd, cv, evidence, model, windowStart };
}

export interface Period { key: string; label: string; score: number; end: number; complete: boolean }
export const PERIODS: Period[] = [
  { key: "train", label: "Training", score: 90, end: 180, complete: true },
  { key: "valid", label: "Validation", score: 151, end: 241, complete: true },
  { key: "test", label: "Test", score: 211, end: 301, complete: true },
  { key: "live", label: "Live demo", score: 302, end: 392, complete: false },
];
export const fmtEnd = (p: Period) => (p.end > 364 ? "28 Jan 2027" : fmtDay(p.end));

export type MethodKey = "recency" | "model" | "raw" | "usd";
export const METHODS: { key: MethodKey; label: string }[] = [
  { key: "recency", label: "Recency rule (primary)" },
  { key: "model", label: "Personal-rhythm model (illustrative)" },
  { key: "raw", label: "Unadjusted value priority" },
  { key: "usd", label: "USD value priority" },
];

const evalCache = new Map<string, ReturnType<typeof computeEval>>();
function computeEval(p: Period) {
  const rows = CUSTOMERS.map((c) => {
    const rh = rhythmAt(c, p.score);
    const inWin = c.txns.filter((t) => t.day <= p.score && t.day >= rh.windowStart);
    const outcome = p.complete ? !c.txns.some((t) => t.type !== "Reversal" && t.day > p.score && t.day <= p.end) : null;
    return { c, rh, raw: inWin.reduce((s, t) => s + t.native, 0), usd: inWin.reduce((s, t) => s + (t.usd ?? 0), 0), outcome };
  }).filter((x) => x.rh.count >= 1);
  const eligible = rows.length;
  const prevalence = p.complete ? rows.filter((x) => x.outcome).length / eligible : null;
  const ranked: Record<MethodKey, typeof rows> = {
    recency: [...rows].sort((a, b) => b.rh.recency! - a.rh.recency! || a.c.id.localeCompare(b.c.id)),
    model: rows.filter((x) => x.rh.model !== null).sort((a, b) => b.rh.model! - a.rh.model! || a.c.id.localeCompare(b.c.id)),
    raw: [...rows].sort((a, b) => b.raw - a.raw || a.c.id.localeCompare(b.c.id)),
    usd: [...rows].sort((a, b) => b.usd - a.usd || a.c.id.localeCompare(b.c.id)),
  };
  const precision = (m: MethodKey, k: number) => {
    if (!p.complete) return null;
    const top = ranked[m].slice(0, k);
    return top.length ? top.filter((x) => x.outcome).length / top.length : null;
  };
  const curve = [10, 20, 30, 50, 75, 100, 150, 200, 300].map((k) => ({ k, recency: precision("recency", k), model: precision("model", k), raw: precision("raw", k), usd: precision("usd", k) }));
  const scored = ranked.model;
  const calib = p.complete
    ? Array.from({ length: 5 }, (_, b) => {
        const bin = scored.filter((x) => x.rh.model! >= b / 5 && x.rh.model! < (b + 1) / 5 + (b === 4 ? 0.01 : 0));
        return { bin: `${b * 20}–${(b + 1) * 20}%`, predicted: bin.length ? bin.reduce((s, x) => s + x.rh.model!, 0) / bin.length : 0, observed: bin.length ? bin.filter((x) => x.outcome).length / bin.length : 0, n: bin.length };
      })
    : [];
  const evidence = { Adequate: 0, Limited: 0, Insufficient: 0 } as Record<Evidence, number>;
  rows.forEach((x) => evidence[x.rh.evidence]++);
  return { rows, eligible, prevalence, ranked, precision, curve, calib, evidence, coverage: (m: MethodKey) => ranked[m].length / eligible };
}
export function evaluate(p: Period) {
  if (!evalCache.has(p.key)) evalCache.set(p.key, computeEval(p));
  return evalCache.get(p.key)!;
}

// ---------- Actions (scored at live cutoff) ----------
export type ActionKind = "Help" | "Sell" | "Investigate" | "Wait";
export const ACTION_KINDS: ActionKind[] = ["Help", "Sell", "Investigate", "Wait"];
export type Priority = "High" | "Medium" | "Low";
export interface ActionRow { c: Customer; rh: Rhythm; action: ActionKind; priority: Priority; reason: string; rule: string; ratio: number | null }
function decide(c: Customer): ActionRow {
  const rh = rhythmAt(c, CUTOFF);
  const rec = rh.recency ?? 999;
  const ratio = rh.median ? rec / Math.max(1, rh.median) : null;
  if (rh.evidence === "Insufficient") {
    return { c, rh, ratio, action: "Wait", priority: rec >= 60 ? "Medium" : "Low", rule: "W1 · Fewer than 4 qualifying events → Wait, no risk estimate",
      reason: `Only ${rh.count} qualifying event${rh.count === 1 ? "" : "s"} in the observation window; usual rhythm cannot be estimated. Risk not estimated.` };
  }
  const priority: Priority = ratio! >= 3 ? "High" : ratio! >= 1.5 ? "Medium" : "Low";
  const base = `${rec} days silent against a usual gap of ${rh.median!.toFixed(0)} days (${ratio!.toFixed(1)}× usual).`;
  if (ratio! >= 4 && rec >= 45) return { c, rh, ratio, priority, action: "Investigate", rule: "I1 · Silence ≥ 4× usual gap and ≥ 45 days → Investigate", reason: `${base} Prolonged silence well beyond personal rhythm; review account status before contact.` };
  if (ratio! >= 2) return { c, rh, ratio, priority, action: "Help", rule: "H1 · Silence ≥ 2× usual gap → Help (service check-in)", reason: `${base} Silence is unusual for this customer; a service check-in is suggested.` };
  if (ratio! < 1.25 && c.tier === "High" && rh.evidence === "Adequate") return { c, rh, ratio, priority, action: "Sell", rule: "S1 · Active within rhythm, High USD tier, adequate evidence → Sell", reason: `${base} Activity is on rhythm with high USD-equivalent activity; eligible for a product conversation.` };
  return { c, rh, ratio, priority, action: "Wait", rule: "W2 · Within usual rhythm, no trigger → Wait", reason: `${base} Activity is within the usual pattern; no action needed now.` };
}
export const ACTIONS: ActionRow[] = CUSTOMERS.map(decide);
export const ACTION_BY_ID = new Map(ACTIONS.map((a) => [a.c.id, a]));
const prioOrder: Record<Priority, number> = { High: 0, Medium: 1, Low: 2 };
export function policyOrder(rows: ActionRow[], mode: "raw" | "usd") {
  return [...rows].sort((a, b) => prioOrder[a.priority] - prioOrder[b.priority] || (mode === "raw" ? b.c.rawValue - a.c.rawValue : b.c.usdValue - a.c.usdValue) || a.c.id.localeCompare(b.c.id));
}
export const POLICY_RAW = policyOrder(ACTIONS, "raw");
export const POLICY_USD = policyOrder(ACTIONS, "usd");
export const POS_RAW = new Map(POLICY_RAW.map((a, i) => [a.c.id, i + 1]));
export const POS_USD = new Map(POLICY_USD.map((a, i) => [a.c.id, i + 1]));
/** Abstention journey example: first insufficient-evidence Wait in policy order. */
export const ABSTAIN_ID = POLICY_USD.find((a) => a.rh.evidence === "Insufficient" && a.rh.count >= 2)!.c.id;

// ---------- helpers ----------
export const fmt = (n: number, dp = 0) => n.toLocaleString("en-US", { minimumFractionDigits: dp, maximumFractionDigits: dp });
export const fmtPct = (n: number | null, dp = 1) => (n === null ? "Unavailable" : `${(n * 100).toFixed(dp)}%`);
export function downloadCsv(name: string, rows: (string | number)[][]) {
  const body = ["# SIGNAL design demo — SYNTHETIC DATA ONLY. Illustrative, not measured BancABC results.", ...rows.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(","))].join("\n");
  const url = URL.createObjectURL(new Blob([body], { type: "text/csv" }));
  const a = document.createElement("a"); a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
