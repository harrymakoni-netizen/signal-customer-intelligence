// AI routes for explaining engine outputs. Every handler is reached only through routes.ts (session + role
// check). The AI explains, drafts and answers; the action always comes from the engine worklist.
import { GUIDE_LABEL, guideAnswer } from "./ai/ask-guide";
import { z } from "zod";

import { aiClient, aiConfigured, aiEnabled, aiModel, aiUnavailableReason } from "./ai/client";
import { aggregatesJson, caseFacts, maskQuestion, serializeAggregates, type CaseFacts } from "./ai/facts";
import {
  askRequest,
  askTemplate,
  briefingCheck,
  briefingRequest,
  briefingTemplate,
  simulateBriefing,
  caseNoteCheck,
  caseNoteRequest,
  caseNoteTemplate,
  cleanText,
  describeFilters,
  LANGUAGES,
  MACHINE_TRANSLATION,
  OUTREACH_ACTIONS,
  outreachDraftCheck,
  outreachRequest,
  outreachTemplate,
  parseAsk,
  parseSegmentNames,
  segmentNamesCheck,
  segmentNamesRequest,
  segmentNamesTemplate,
  type AskFilters,
  type AskVocabulary,
  type Lang,
  type SegmentProfileFacts,
  unusualCheck,
  unusualRequest,
  unusualTemplate,
  withNextStep,
} from "./ai/features";
import {
  AI_BADGE,
  AI_USAGE_LIMIT,
  aiUsage,
  allowAiCall,
  cacheKey,
  runFeature,
  TEMPLATE_LABEL,
  MAX_AI_CALLS_PER_MIN,
} from "./ai/service";
import { PROMPTS } from "./ai/prompts";
import { PROVIDER_LABEL, selectedProvider } from "./ai/routing";
import * as v1 from "./api-v1";
import { ROLE_NAMES } from "../lib/signal/role-names";
import { GENERAL_LABEL, generalCheck, generalRequest, parseGeneral } from "./ai/ask-general";
import { approvedOffer } from "./offers";
import * as reports from "./reports";
import {
  answerFromReport,
  askReportRequest,
  asksForCustomers,
  helpAnswer,
  isSmallTalk,
  parseReportCall,
  reportCallTemplate,
  simulateReportCall,
} from "./ai/ask-reports";
import {
  getAiEval,
  getDirectory,
  getDrift,
  getIndex,
  getManagement,
  getSegments,
  getSummary,
  getWorklist,
  isKnown,
  segmentOf,
} from "./engine-data";
import { ipHash, type Auth } from "./security/session";
import type { SignalStore } from "./security/store";

const { json, fail } = v1;
type Scope = { dataset?: string; asOf?: string };
const PID = /^C-\d{5}$/;

async function checkScope(p: Scope) {
  if (
    !p.dataset ||
    !p.asOf ||
    !/^[a-z0-9_]{1,64}$/.test(p.dataset) ||
    !(await isKnown(p.dataset, p.asOf))
  )
    return fail(404, "unknown dataset or scoring date");
  const s = await getSummary(p.dataset, p.asOf);
  return {
    dataset: p.dataset, asOf: p.asOf, engineVersion: s?.engine_version ?? "unknown",
    synthetic: s?.engineering_test_only === true,
  };
}
async function readBody(req: Request): Promise<unknown | Response> {
  try {
    return await req.json();
  } catch {
    return fail(400, "body must be JSON");
  }
}
const limited = () =>
  fail(
    429,
    `AI limit reached (${MAX_AI_CALLS_PER_MIN} requests per minute). Wait a minute and try again.`,
  );

/** Rule ids the engine knows for this date (so the checker can spot a wrong rule name). */
async function ruleIds(ds: string, asOf: string) {
  const w = await getWorklist(ds, asOf);
  return [...new Set((w?.rows ?? []).map((r) => r.rule_id))];
}

async function factsFor(ds: string, asOf: string, pid: string): Promise<CaseFacts | Response> {
  const w = await getWorklist(ds, asOf);
  const row = w?.byPid.get(pid);
  if (!row) return fail(404, "customer not on this worklist");
  const prof = await v1.profileFacts(
    ds,
    asOf,
    pid,
    row.action === "Sell" ? (row.suggested_product ?? null) : null,
  );
  return caseFacts(row, asOf, await segmentOf(ds, asOf, pid), {
    next_step: prof?.next_step.text ?? null,
    possible_reasons: (prof?.reasons ?? []).map((r) => r.text),
  });
}

const envelope = <T>(o: {
  value: T;
  source: string;
  verified: boolean;
  model: string | null;
  label: string;
  fallback_reason: string | null;
  cached: boolean;
}) => ({
  source: o.source,
  verified: o.verified,
  model: o.model,
  label: o.label,
  fallback_reason: o.fallback_reason,
  cached: o.cached,
});

const AI_OFF = () =>
  fail(503, "AI features are switched off on this server (SIGNAL_AI_ENABLED is not true).");

export async function status(store?: SignalStore) {
  const provider = selectedProvider();
  return json({
    enabled: aiEnabled(),
    configured: aiConfigured(),
    provider,
    provider_label: provider ? PROVIDER_LABEL[provider] : "Unavailable",
    setup_note: aiUnavailableReason(),
    model: aiModel(),
    badge: AI_BADGE,
    template_label: TEMPLATE_LABEL,
    rate_limit_per_min: MAX_AI_CALLS_PER_MIN,
    ...(store ? { usage: await aiUsage(store), usage_window: AI_USAGE_LIMIT } : {}),
  });
}

/**
 * IT Administrator: check the selected provider with a one-word response and no customer data.
 */
export async function test(req: Request, store: SignalStore, a: Auth) {
  const provider = selectedProvider();
  const providerLabel = provider ? PROVIDER_LABEL[provider] : "AI provider";
  const base = { enabled: aiEnabled(), configured: aiConfigured(), model: aiModel(), provider };
  const say = (ok: boolean, message: string, extra: Record<string, unknown> = {}) =>
    json({ ...base, ok, message, ...extra });
  const audit = (ok: boolean, detail: string) =>
    store.appendAudit({
      user_id: a.user.id,
      username: a.user.username,
      role: a.user.role,
      ip_hash: ipHash(req),
      event: "ai_test",
      pid: null,
      details: JSON.stringify({ ok, detail, model: aiModel(), provider }),
    });
  if (!aiEnabled()) {
    await audit(false, "switched off");
    return say(false, "AI is switched off: SIGNAL_AI_ENABLED is not set to true in Render.");
  }
  const unavailable = aiUnavailableReason();
  if (unavailable) {
    await audit(false, unavailable);
    return say(false, `${unavailable}.`);
  }
  if (!allowAiCall(a.user.id)) return limited();
  const client = await aiClient();
  if (!client) return say(false, "AI is not available on this server.");
  const t0 = Date.now();
  try {
    const diagnostic = () => client.generate({
      system: PROMPTS.diagnostic,
      prompt: "Reply with the single word OK.",
      temperature: 0,
      maxOutputTokens: 16,
    });
    const r = await diagnostic().catch(() => diagnostic());
    const ms = Date.now() - t0;
    if (r.text.trim() !== "OK") {
      await audit(false, "unexpected diagnostic response");
      return say(false, `${providerLabel} returned an unexpected response.`);
    }
    await audit(true, `${ms} ms`);
    return say(true, provider === "simulator"
      ? `Simulator answered in ${ms} ms (simulated).`
      : `${providerLabel} answered in ${ms} ms.`, {
      latency_ms: ms,
      reply: "OK",
    });
  } catch (e) {
    // The error message is used for classification only and never sent to the browser or audit.
    const raw = e instanceof Error ? e.message : String(e);
    const status = (e as { status?: number } | null)?.status;
    const hint = status === 401 || status === 403 || /api key|API_KEY|permission|403|401|unauthor/i.test(raw)
      ? `${providerLabel} refused the key. Check its authentication settings.`
      : status === 404 || /not found|404|model/i.test(raw)
        ? `${providerLabel} does not know the model. Check the configured model name.`
        : status === 429 || /quota|429|exhaust|rate/i.test(raw)
          ? `${providerLabel} says the quota or rate limit was reached.`
          : /timeout|abort|network|fetch|ENOTFOUND|ECONN/i.test(raw)
            ? `SIGNAL could not reach ${providerLabel} (network or timeout).`
            : `${providerLabel} returned an error.`;
    await audit(false, hint);
    return say(false, hint);
  }
}

// ------------------------------------------------------------------------------------ case note
/** The customer is outside the signed-in user's portfolio or branch. */
async function outside(sc: { dataset: string }, pid: string, allowed: v1.Allowed) {
  if (!allowed) return null;
  const dir = await getDirectory(sc.dataset);
  return allowed(pid, dir.byPid.get(pid) ?? null)
    ? null
    : fail(403, "This customer is outside your portfolio.");
}

export async function caseNote(
  req: Request,
  store: SignalStore,
  a: Auth,
  p: Scope & { pid?: string },
  allowed: v1.Allowed = null,
) {
  if (!aiEnabled()) return AI_OFF();
  const sc = await checkScope(p);
  if (sc instanceof Response) return sc;
  if (!p.pid || !PID.test(p.pid)) return fail(400, "invalid pid");
  const out1 = await outside(sc, p.pid, allowed);
  if (out1) return out1;
  const facts = await factsFor(sc.dataset, sc.asOf, p.pid);
  if (facts instanceof Response) return facts;
  if (!allowAiCall(a.user.id)) return limited();
  const ids = await ruleIds(sc.dataset, sc.asOf);
  const out = await runFeature(
    {
      feature: "case_note",
      pid: p.pid,
      key: cacheKey({ feature: "case_note", pid: p.pid, ...sc }),
      request: (strict) => caseNoteRequest(facts, strict),
      parse: (r) => withNextStep(cleanText(r), facts),
      check: (t) => caseNoteCheck(t, facts, ids),
      template: () => caseNoteTemplate(facts),
      simulate: () => ({ text: `The rules recommend ${facts.action}. The evidence is ${facts.evidence ?? "unavailable"}. Review the activity history before making contact.` }),
    },
    { store, req, auth: a, synthetic: sc.synthetic },
  );
  return json({ pid: p.pid, action: facts.action, note: out.value, ...envelope(out) });
}

// ------------------------------------------------------------------------------------- outreach
const outreachBody = z
  .object({
    language: z.enum(["en", "sn", "nd"]).default("en"),
    channel: z.enum(["sms", "whatsapp", "email"]).default("sms"),
    /** A product offer a Branch Manager approved for this customer: the draft is about that offer. */
    offer_product: z.string().trim().min(1).max(80).optional(),
  })
  .strict();

export async function outreach(
  req: Request,
  store: SignalStore,
  a: Auth,
  p: Scope & { pid?: string },
  allowed: v1.Allowed = null,
) {
  if (!aiEnabled()) return AI_OFF();
  const sc = await checkScope(p);
  if (sc instanceof Response) return sc;
  if (!p.pid || !PID.test(p.pid)) return fail(400, "invalid pid");
  const out1 = await outside(sc, p.pid, allowed);
  if (out1) return out1;
  const raw = await readBody(req);
  if (raw instanceof Response) return raw;
  const b = outreachBody.safeParse(raw);
  if (!b.success)
    return fail(400, "language must be en, sn or nd, and channel must be SMS, WhatsApp or email", b.error.issues);
  const baseFacts = await factsFor(sc.dataset, sc.asOf, p.pid);
  if (baseFacts instanceof Response) return baseFacts;
  let facts = baseFacts;
  if (b.data.offer_product) {
    if (!(await approvedOffer(store, sc.dataset, p.pid, b.data.offer_product)))
      return fail(409, "that offer is not approved yet: a Branch Manager approves first");
    facts = { ...baseFacts, action: "Sell", suggested_product: b.data.offer_product };
  } else if (!(OUTREACH_ACTIONS as readonly string[]).includes(facts.action)) {
    return fail(409, "outreach drafts are only for Help, Service first and Sell");
  } else if (facts.action === "Sell") {
    facts = { ...facts, suggested_product: null };
  }
  if (!allowAiCall(a.user.id)) return limited();
  const ids = await ruleIds(sc.dataset, sc.asOf);
  const { language, channel } = b.data;
  const out = await runFeature(
    {
      feature: "outreach",
      pid: p.pid,
      key: cacheKey({
        feature: "outreach",
        pid: p.pid,
        ...sc,
        variant: `${language}:${channel}:${b.data.offer_product ?? ""}`,
      }),
      request: (strict) => outreachRequest(facts, language as Lang, channel, strict),
      parse: cleanText,
      check: (t) => outreachDraftCheck(t, facts, ids, channel),
      template: () => outreachTemplate(facts, language as Lang, channel),
      simulate: () => ({ text: outreachTemplate(facts, language as Lang, channel) }),
    },
    { store, req, auth: a, synthetic: sc.synthetic },
  );
  return json({
    pid: p.pid,
    action: facts.action,
    language,
    language_name: LANGUAGES[language as Lang],
    channel,
    draft: out.value,
    translation_note: language === "en" ? null : MACHINE_TRANSLATION,
    never_sent: "SIGNAL never sends drafts to customers. Review and edit the draft before recording a simulation.",
    ...envelope(out),
  });
}

// ----------------------------------------------------------------------------------- Ask SIGNAL
async function vocabulary(ds: string, asOf: string): Promise<AskVocabulary> {
  const w = await getWorklist(ds, asOf);
  const rows = w?.rows ?? [];
  const uniq = (xs: (string | null)[]) => [...new Set(xs.filter((x): x is string => !!x))].sort();
  const seg = await getSegments(ds);
  return {
    segments: uniq(rows.map((r) => r.segment)),
    branches: uniq(rows.map((r) => r.branch)),
    provinces: [], // not in the worklist rows of the current datasets
    behaviourSegments: seg?.dates[asOf] ? seg.k : 0,
  };
}

const askBody = z.object({ question: z.string().trim().min(3).max(300) }).strict();
/** The manager assistant also answers "hi" and "ok": a short message gets a reply, not an error. */
const askReportsBody = z.object({ question: z.string().trim().min(1).max(300) }).strict();

/** Filters -> the same query the worklist API takes. */
export function filtersToQuery(f: AskFilters): URLSearchParams {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(f)) if (v !== undefined) q.set(k, String(v));
  if (!q.has("size")) q.set("size", "50");
  return q;
}

export async function ask(
  req: Request,
  store: SignalStore,
  a: Auth,
  p: Scope,
  hidden: Set<string>,
  allowed: v1.Allowed = null,
) {
  if (!aiEnabled()) return AI_OFF();
  const sc = await checkScope(p);
  if (sc instanceof Response) return sc;
  const raw = await readBody(req);
  if (raw instanceof Response) return raw;
  const b = askBody.safeParse(raw);
  if (!b.success) return fail(400, "ask a question of 3 to 300 characters");
  if (!allowAiCall(a.user.id)) return limited();
  const v = await vocabulary(sc.dataset, sc.asOf);
  const question = maskQuestion(b.data.question);
  const out = await runFeature(
    {
      feature: "ask",
      pid: null,
      key: cacheKey({ feature: "ask", ...sc, variant: question.toLowerCase() }),
      request: (strict) => askRequest(question, v, strict),
      parse: (r) => parseAsk(r, v),
      check: () => ({ ok: true, problems: [] }), // the schema validation in parse is the check
      template: () => askTemplate(question, v),
      simulate: () => ({
        text: "",
        functionCalls: [{ name: "query_worklist", args: askTemplate(question, v) }],
      }),
    },
    { store, req, auth: a, synthetic: sc.synthetic },
  );
  const filters = out.value;
  const mapped = Object.keys(filters).some((k) => k !== "size" && k !== "order");
  const suggestions = [
    `action (${["Help", "Service first", "Sell", "Investigate", "Wait"].join(", ")})`,
    "risk_band, tier, segment, branch, early_warning",
    "recency_min / recency_max (days), overdue_min / overdue_max (ratio)",
    ...(v.behaviourSegments ? [`behaviour_segment (1-${v.behaviourSegments})`] : []),
  ];
  if (!mapped)
    return json({
      question,
      mapped: false,
      message: "This question could not be mapped to worklist filters. Try one of these filters.",
      suggestions,
      interpreted: filters,
      interpreted_as: describeFilters(filters),
      ...envelope(out),
    });
  // execute through the existing worklist API (same validation, holdout hiding and dataset/date scope)
  const url = new URL(req.url);
  url.search = filtersToQuery(filters).toString();
  const res = await v1.worklist(sc, new Request(url, { method: "GET" }), hidden, allowed);
  const data = (await res.json()) as Record<string, unknown>;
  if (!res.ok)
    return json({
      question,
      mapped: false,
      message: String(data["error"] ?? "query failed"),
      suggestions,
      interpreted: filters,
      interpreted_as: describeFilters(filters),
      ...envelope(out),
    });
  return json({
    question,
    mapped: true,
    interpreted: filters,
    interpreted_as: describeFilters(filters),
    total: data["total"],
    rows: data["rows"],
    ...envelope(out),
  });
}

// ------------------------------------------------------------------------------------- briefing
export async function briefingFacts(ds: string, asOf: string) {
  const m = (await getManagement(ds, asOf)) as Record<string, unknown> | null;
  if (!m) return null;
  const idx = await getIndex();
  const dates =
    idx.datasets
      .find((d) => d.name === ds)
      ?.dates.map((d) => d.as_of)
      .filter((d) => d < asOf)
      .sort() ?? [];
  const prevDate = dates.at(-1);
  const prev = prevDate
    ? ((await getManagement(ds, prevDate)) as Record<string, unknown> | null)
    : null;
  const drift = (await getDrift(ds)) as { pairs?: { to: string }[]; threshold?: number } | null;
  return serializeAggregates({
    as_of: asOf,
    caption: m["caption"],
    privacy: m["privacy"],
    kpis: m["kpis"],
    flagged_usd_activity_by_currency: m["flagged_usd_activity_by_currency"],
    previous: prev ? { as_of: prevDate, kpis: prev["kpis"] } : null,
    drift: (drift?.pairs ?? []).filter((x) => x.to === asOf),
    drift_threshold: drift?.threshold,
  }) as Record<string, unknown>;
}

export async function briefing(req: Request, store: SignalStore, a: Auth, p: Scope) {
  if (!aiEnabled()) return AI_OFF();
  const sc = await checkScope(p);
  if (sc instanceof Response) return sc;
  const raw = req.body ? await readBody(req) : {};
  if (raw instanceof Response) return raw;
  const input = z.object({ period: z.enum(["weekly", "monthly"]).default("weekly") }).strict().safeParse(raw);
  if (!input.success) return fail(400, "period must be weekly or monthly", input.error.issues);
  const { period } = input.data;
  const base = await briefingFacts(sc.dataset, sc.asOf);
  if (!base) return fail(404, "no management view for this date");
  if (!allowAiCall(a.user.id)) return limited();
  const risks = await reports.buildReport("highrisk", sc.dataset, sc.asOf, { period }, null);
  const facts = { ...base, period, approaching_dormancy: risks?.totals ?? null };
  const templateFacts = facts as Parameters<typeof briefingTemplate>[0];
  const factsJson = aggregatesJson(facts);
  const out = await runFeature(
    {
      feature: "briefing",
      key: cacheKey({ feature: "briefing", ...sc, variant: period }),
      request: (strict) => briefingRequest(factsJson, strict),
      parse: cleanText,
      check: (t) => briefingCheck(t, facts),
      template: () => briefingTemplate(templateFacts),
      simulate: () => ({ text: simulateBriefing(templateFacts) }),
    },
    { store, req, auth: a, synthetic: sc.synthetic },
  );
  return json({ as_of: sc.asOf, period, briefing: out.value, ...envelope(out) });
}

// ------------------------------------------------------------------------------------- segments
export async function segments(req: Request, store: SignalStore, a: Auth, p: Scope) {
  const sc = await checkScope(p);
  if (sc instanceof Response) return sc;
  const s = await getSegments(sc.dataset);
  const d = s?.dates[sc.asOf];
  if (!s || !d)
    return json({
      available: false,
      reason: "behavioural segments are not built for this dataset and date (run engine build)",
    });
  const profiles = d.profiles.map((x) => ({
    segment: x.segment,
    size: x.size.suppressed ? "<10" : x.size.value,
    median: x.median,
    value_90_median: x.value_90_median,
    action_mix: serializeAggregates(x.action_mix) as Record<string, number | string | null>,
  })) satisfies SegmentProfileFacts[];
  // names are generated from the train-date centroids so they stay the same on every date
  const train = s.dates[s.train_date];
  const trainProfiles: SegmentProfileFacts[] = (train ?? d).profiles.map((x) => ({
    segment: x.segment,
    size: x.size.suppressed ? "<10" : x.size.value,
    median: x.median,
    value_90_median: x.value_90_median,
    action_mix: serializeAggregates(x.action_mix) as Record<string, number | string | null>,
  }));
  const names = !aiEnabled()
    ? {
        value: segmentNamesTemplate(trainProfiles),
        source: "template",
        verified: false,
        model: null,
        label: "Numbered segments (AI switched off)",
        fallback_reason: "AI switched off",
        cached: false,
      }
    : allowAiCall(a.user.id)
      ? await runFeature(
          {
            feature: "segment_names",
            key: cacheKey({
              feature: "segment_names",
              dataset: sc.dataset,
              asOf: s.train_date,
              engineVersion: sc.engineVersion,
            }),
            request: (strict) => segmentNamesRequest(trainProfiles, strict),
            parse: (r) => parseSegmentNames(r, s.k),
            check: (n) => segmentNamesCheck(n, trainProfiles),
            template: () => segmentNamesTemplate(trainProfiles),
          },
          { store, req, auth: a, synthetic: sc.synthetic },
        )
      : {
          value: segmentNamesTemplate(trainProfiles),
          source: "template",
          verified: false,
          model: null,
          label: TEMPLATE_LABEL,
          fallback_reason: "AI limit reached",
          cached: false,
        };
  return json({
    available: true,
    label: s.label,
    method: s.method,
    features: s.features,
    value_basis: s.value_basis,
    k: s.k,
    silhouette_by_k: s.silhouette_by_k,
    train_date: s.train_date,
    stability: s.stability,
    as_of: sc.asOf,
    customers: d.customers,
    profiles: d.profiles,
    names: names.value,
    names_ai: envelope(names),
  });
}

// ------------------------------------------------------------------------------------ AI quality
export async function quality() {
  const e = await getAiEval();
  return json(
    e ?? {
      status: "not run",
      note: "The live evaluation runs only when GEMINI_API_KEY is set (npm run ai:eval).",
    },
  );
}

// ------------------------------------------------------------------------- Ask SIGNAL (managers)
/**
 * Run 3: a manager's question answered with a report. Gemini picks the report and its filters; the figures and
 * the words come from the report itself. The Marketing Head and the IT Administrator get totals and trends
 * only: questions about individual customers are refused. Branch Managers get their own branch.
 */
export async function askReports(
  req: Request,
  store: SignalStore,
  a: Auth,
  p: Scope,
  allowed: v1.Allowed,
  who: string | null = null,
) {
  // works with AI off too: the question is then routed by keywords; figures always come from the reports

  const sc = await checkScope(p);
  if (sc instanceof Response) return sc;
  const raw = await readBody(req);
  if (raw instanceof Response) return raw;
  const b = askReportsBody.safeParse(raw);
  if (!b.success) return fail(400, "type a question of up to 300 characters");
  const question = maskQuestion(b.data.question);
  if (
    asksForCustomers(b.data.question) &&
    (a.user.role === "viewer" || a.user.role === "admin" || a.user.role === "executive")
  ) {
    await store.appendAudit({
      user_id: a.user.id,
      username: a.user.username,
      role: a.user.role,
      ip_hash: ipHash(req),
      event: "ai_refused",
      pid: null,
      details: JSON.stringify({ feature: "ask_reports", reason: "customer-level question" }),
    });
    return json({
      question,
      refused: true,
      answer:
        "I can only give totals and trends for your role, not individual customers. Customer lists are for Relationship and Branch Managers.",
    });
  }
  // "what does this mean / how does it work" questions about SIGNAL itself: fixed guide text, no AI needed
  const guide = guideAnswer(question);
  if (guide)
    return json({
      question,
      refused: false,
      report_kind: null,
      filters: {},
      guide: true,
      answer: guide,
      label: GUIDE_LABEL,
    });
  if (!allowAiCall(a.user.id)) return limited();
  const o = await reports.reportOptions(sc.dataset);
  const out = await runFeature(
    {
      feature: "ask_reports",
      pid: null,
      key: cacheKey({
        feature: "ask_reports",
        ...sc,
        variant: `${a.user.role}:${question.toLowerCase()}`,
      }),
      request: (strict) => askReportRequest(question, o, strict),
      parse: (r) => parseReportCall(r, o),
      check: () => ({ ok: true, problems: [] }), // values are restricted to the dataset's lists in parse
      template: () => reportCallTemplate(question, o),
      simulate: () => simulateReportCall(question, o),
    },
    { store, req, auth: a, synthetic: sc.synthetic },
  );
  if (out.value.kind === null) {
    // a greeting or thanks: the friendly help text with this role's examples
    if (isSmallTalk(question) || !aiEnabled())
      return json({
        question,
        refused: false,
        report_kind: null,
        filters: {},
        answer: helpAnswer(question, a.user.role),
        ...envelope(out),
      });
    // anything else the reports cannot answer: a general answer in plain words, labelled, with no bank figures
    if (!allowAiCall(a.user.id)) return limited();
    const gen = await runFeature(
      {
        feature: "ask_general",
        pid: null,
        key: cacheKey({
          feature: "ask_general",
          ...sc,
          variant: `${a.user.role}:${question.toLowerCase()}`,
        }),
        request: (strict) => generalRequest(question, ROLE_NAMES[a.user.role], strict),
        parse: parseGeneral,
        check: generalCheck,
        template: () => helpAnswer(question, a.user.role),
      },
      { store, req, auth: a, synthetic: sc.synthetic },
    );
    return json({
      question,
      refused: false,
      report_kind: null,
      filters: {},
      general: gen.source === "ai",
      answer: gen.value,
      ...envelope(gen),
      ...(gen.source === "ai" ? { label: `${gen.label} · ${GENERAL_LABEL}` } : {}),
    });
  }
  const r = await reports.buildReport(
    out.value.kind,
    sc.dataset,
    sc.asOf,
    out.value.filters,
    allowed,
    who,
  );
  if (!r) return fail(404, "this report is not available for this dataset (run engine build)");
  return json({
    question,
    refused: false,
    report_kind: out.value.kind,
    filters: out.value.filters,
    answer: answerFromReport(r),
    figures_from: `${r.title} report (${r.source})`,
    report: r,
    customer_note:
      asksForCustomers(b.data.question) && (a.user.role === "supervisor" || a.user.role === "rm")
        ? "For the customers themselves, open My customers or the branch overview."
        : null,
    ...envelope(out),
  });
}

// ----------------------------------------------------------------- "unusual for them" explanation
export async function unusual(
  req: Request,
  store: SignalStore,
  a: Auth,
  p: Scope & { pid?: string },
  allowed: v1.Allowed,
) {
  if (!aiEnabled()) return AI_OFF();
  const sc = await checkScope(p);
  if (sc instanceof Response) return sc;
  if (!p.pid || !PID.test(p.pid)) return fail(400, "invalid pid");
  const o = await outside(sc, p.pid, allowed);
  if (o) return o;
  const facts = await factsFor(sc.dataset, sc.asOf, p.pid);
  if (facts instanceof Response) return facts;
  if (!allowAiCall(a.user.id)) return limited();
  const out = await runFeature(
    {
      feature: "unusual",
      pid: p.pid,
      key: cacheKey({ feature: "unusual", pid: p.pid, ...sc }),
      request: (strict) => unusualRequest(facts, strict),
      parse: cleanText,
      check: (t) => unusualCheck(t, facts),
      template: () => unusualTemplate(facts),
      simulate: () => ({ text: unusualTemplate(facts) }),
    },
    { store, req, auth: a, synthetic: sc.synthetic },
  );
  return json({ pid: p.pid, explanation: out.value, ...envelope(out) });
}
