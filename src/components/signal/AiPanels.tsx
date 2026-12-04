// AI panels for checked drafts and deterministic templates from engine facts.
import { useQuery } from "@tanstack/react-query";
import { Copy, Search, Sparkles, X } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  runWorklistFilters,
  useAiQuality,
  useAsk,
  useBriefing,
  useCaseNote,
  useMe,
  useOutreach,
  useSegments,
  useAiStatus,
  type AiMetaApi,
  type AskApi,
  type AskFiltersApi,
  type BriefingApi,
  type OutreachApi,
  type Scope,
  type WorkRowApi,
} from "@/lib/signal/api-client";
import { useSignal } from "@/lib/signal/store";
import { cn } from "@/lib/utils";
import { ActionTag, Panel, selectCls } from "./bits";
import type { ActionKind } from "@/lib/signal/data";

const btn =
  "inline-flex items-center gap-1.5 rounded-md border border-border bg-card px-3 py-1.5 text-[13px] font-medium hover:bg-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-60";

/** Display the provider label and the result of the automated check. */
export function AiBadge({
  m,
  verifiedText = "Facts verified ✓",
}: {
  m: AiMetaApi;
  verifiedText?: string;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2 text-[11px]">
      <span
        className={cn(
          "inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-medium",
          m.source === "ai" ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground",
        )}
        title={m.fallback_reason ?? (m.model ? `model ${m.model}` : undefined)}
      >
        {m.source === "ai" && <Sparkles className="size-3" />}
        {m.label}
      </span>
      {m.source === "ai" && m.verified && (
        <span className="rounded bg-success-soft px-1.5 py-0.5 font-medium text-success">
          {verifiedText}
        </span>
      )}
      {m.model && <span className="text-muted-foreground">{m.model}</span>}
    </div>
  );
}

/** Renders its children only when the server's AI switch is on (SIGNAL_AI_ENABLED=true). Off by default. */
export function AiOnly({ children }: { children: ReactNode }) {
  const on = useAiStatus().data?.enabled === true;
  return on ? <>{children}</> : null;
}

// ------------------------------------------------------------------------------------ case note
export function CaseNoteCard({ scope, pid }: { scope: Scope; pid: string }) {
  const [on, setOn] = useState(false);
  const { s: view, set: setView } = useSignal();
  useEffect(() => {
    setOn(false);
  }, [pid, scope.dataset, scope.asOf]);
  useEffect(() => {
    if (view.profileAuto === "case" && view.profilePid === pid) {
      setOn(true);
      setView({ profileAuto: "" });
    }
  }, [view.profileAuto, view.profilePid, pid, setView]);
  const q = useCaseNote(scope, pid, on);
  return (
    <div className="rounded-md border border-border bg-card p-3">
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="eyebrow">AI case note</div>
        {!on && (
          <Button variant="unstyled" size="unstyled" className={btn} onClick={() => setOn(true)}>
            <Sparkles className="size-3.5" /> Write case note
          </Button>
        )}
      </div>
      {on && q.isLoading && <p className="text-[13px] text-muted-foreground">Writing…</p>}
      {q.isError && <p className="text-[13px] text-destructive">{(q.error as Error).message}</p>}
      {q.data && (
        <>
          <p className="text-[14px] leading-relaxed">{q.data.note}</p>
          <div className="mt-2">
            <AiBadge m={q.data} />
          </div>
          <p className="mt-1 text-[11px] text-muted-foreground">
            The action comes from the rules ({q.data.action}); the note explains it and never
            changes it.
          </p>
        </>
      )}
    </div>
  );
}

// ------------------------------------------------------------------------------------- outreach
export function OutreachPanel({
  scope,
  pid,
  onText,
}: {
  scope: Scope;
  pid: string;
  onText: (t: string) => void;
}) {
  const [language, setLanguage] = useState<"en" | "sn" | "nd">("en");
  const [channel, setChannel] = useState<OutreachApi["channel"]>("sms");
  const [text, setText] = useState("");
  const m = useOutreach(scope, pid);
  const { s: view, set: setView } = useSignal();
  useEffect(() => {
    setText("");
    onText("");
    m.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pid]);
  useEffect(() => {
    if (view.profileAuto === "draft" && view.profilePid === pid) {
      setView({ profileAuto: "" });
      m.mutate(
        { language, channel },
        {
          onSuccess: (r) => {
            setText(r.draft);
            onText(r.draft);
          },
          onError: (e) => toast.error(e.message),
        },
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view.profileAuto, view.profilePid, pid]);
  const gen = () =>
    m.mutate(
      { language, channel },
      {
        onSuccess: (r) => {
          setText(r.draft);
          onText(r.draft);
        },
        onError: (e) => toast.error(e.message),
      },
    );
  return (
    <div className="mt-3 rounded-md border border-border bg-card p-3">
      <div className="eyebrow mb-2">Customer message draft</div>
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex flex-col gap-1 text-[12px]">
          Language
          <select
            className={selectCls}
            value={language}
            onChange={(e) => setLanguage(e.target.value as typeof language)}
          >
            <option value="en">English</option>
            <option value="sn">Shona</option>
            <option value="nd">Ndebele</option>
          </select>
        </label>
        <label className="flex flex-col gap-1 text-[12px]">
          Channel
          <select
            className={selectCls}
            value={channel}
            onChange={(e) => setChannel(e.target.value as typeof channel)}
          >
            <option value="sms">SMS</option>
            <option value="whatsapp">WhatsApp</option>
            <option value="email">Short email</option>
          </select>
        </label>
        <Button
          variant="unstyled"
          size="unstyled"
          className={btn}
          onClick={gen}
          disabled={m.isPending}
        >
          <Sparkles className="size-3.5" /> {m.isPending ? "Drafting…" : "Draft message"}
        </Button>
      </div>
      {m.data && (
        <>
          {m.data.translation_note && (
            <p
              role="note"
              className="mt-2 rounded bg-warning-soft px-2 py-1 text-[12px] font-medium text-warning"
            >
              {m.data.translation_note}
            </p>
          )}
          <textarea
            aria-label="Outreach draft"
            value={text}
            maxLength={1200}
            rows={channel === "email" ? 8 : 4}
            onChange={(e) => {
              setText(e.target.value);
              onText(e.target.value);
            }}
            className="mt-2 w-full rounded-md border border-input bg-card px-3 py-2 text-[14px]"
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <AiBadge m={m.data} verifiedText="Content checks passed ✓" />
            <span className="text-[11px] text-muted-foreground">{text.length} characters</span>
            <Button
              variant="unstyled"
              size="unstyled"
              className={btn}
              onClick={() =>
                navigator.clipboard
                  ?.writeText(text)
                  .then(() => toast.success("Copied. Edit and send it yourself."))
              }
            >
              <Copy className="size-3.5" /> Copy
            </Button>
          </div>
          <p className="mt-1 text-[11px] text-muted-foreground">
            The edited text is saved with your decision when you record one.
          </p>
        </>
      )}
    </div>
  );
}

// ----------------------------------------------------------------------------------- Ask SIGNAL
function ResultTable({ rows, total }: { rows: WorkRowApi[]; total: number }) {
  const { open } = useSignal();
  return (
    <div className="mt-3 overflow-x-auto">
      <p className="mb-1 text-[12px] text-muted-foreground">
        {total.toLocaleString("en-US")} customers match; showing {rows.length} in USD rank order.
      </p>
      <table className="w-full text-[13px]">
        <thead className="text-left text-muted-foreground">
          <tr>
            <th className="px-2 py-1">Customer</th>
            <th className="px-2 py-1">Action</th>
            <th className="px-2 py-1">Branch</th>
            <th className="px-2 py-1">Segment</th>
            <th className="px-2 py-1">Tier</th>
            <th className="px-2 py-1 text-right">Recency (days)</th>
            <th className="px-2 py-1 text-right">Overdue ratio</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.pid} className="border-t border-border">
              <td className="px-2 py-1">
                <Button
                  variant="unstyled"
                  size="unstyled"
                  className="font-mono text-primary underline-offset-2 hover:underline"
                  onClick={() => open(r.pid)}
                >
                  {r.pid}
                </Button>
              </td>
              <td className="px-2 py-1">
                <ActionTag a={r.action as ActionKind} />
              </td>
              <td className="px-2 py-1">{r.branch ?? "—"}</td>
              <td className="px-2 py-1">{r.segment ?? "—"}</td>
              <td className="px-2 py-1">{r.tier_segment ?? "—"}</td>
              <td className="tnum px-2 py-1 text-right">{r.recency}</td>
              <td className="tnum px-2 py-1 text-right">{r.overdue_ratio.toFixed(2)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function AskSignal() {
  const { s } = useSignal();
  const scope = { dataset: s.dataset, asOf: s.asOf };
  const [question, setQuestion] = useState("");
  const [filters, setFilters] = useState<AskFiltersApi | null>(null);
  const [edited, setEdited] = useState(false);
  const ask = useAsk(scope);
  const res: AskApi | undefined = ask.data;
  useEffect(() => {
    if (res) {
      setFilters(res.interpreted);
      setEdited(false);
    }
  }, [res]);
  const rerun = useQuery({
    queryKey: ["ask-edited", scope, filters],
    queryFn: () => runWorklistFilters(scope, filters ?? {}),
    enabled: edited && !!filters && Object.keys(filters).length > 0,
    retry: false,
  });
  const examples = [
    "Top value SME customers in Bulawayo who are overdue",
    "Restricted accounts still transacting this month",
  ];
  return (
    <Panel
      title={
        <span className="inline-flex items-center gap-2">
          <Sparkles className="size-4 text-primary" /> Ask SIGNAL
        </span>
      }
      sub="Ask in plain English. SIGNAL translates your question into filters and applies them to the worklist."
    >
      <form
        className="flex flex-wrap gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (question.trim().length >= 3) ask.mutate(question.trim());
        }}
      >
        <span className="relative min-w-[260px] flex-1">
          <Search className="absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
          <input
            aria-label="Ask SIGNAL"
            value={question}
            maxLength={300}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder={examples[0]}
            className="h-9 w-full rounded-md border border-input bg-card pl-8 pr-3 text-[14px]"
          />
        </span>
        <Button
          variant="unstyled"
          size="unstyled"
          type="submit"
          className={btn}
          disabled={ask.isPending}
        >
          {ask.isPending ? "Thinking…" : "Ask"}
        </Button>
      </form>
      <div className="mt-2 flex flex-wrap gap-2 text-[12px]">
        {examples.map((e) => (
          <Button
            key={e}
            variant="unstyled"
            size="unstyled"
            className="text-primary underline-offset-2 hover:underline"
            onClick={() => setQuestion(e)}
          >
            “{e}”
          </Button>
        ))}
      </div>
      {ask.isError && <p className="mt-2 text-[13px] text-destructive">{ask.error.message}</p>}
      {res && (
        <div className="mt-3">
          <div className="flex flex-wrap items-center gap-2 text-[13px]">
            <span className="font-medium">Interpreted as:</span>
            {filters && Object.keys(filters).length ? (
              Object.entries(filters).map(([k, v]) => (
                <span
                  key={k}
                  className="inline-flex items-center gap-1 rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-[12px]"
                >
                  {k} =
                  <input
                    aria-label={`filter ${k}`}
                    className="min-w-0 bg-transparent"
                    size={Math.max(3, String(v).length + 1)}
                    defaultValue={String(v)}
                    onBlur={(e) => {
                      const val = e.target.value.trim();
                      const typed =
                        typeof v === "number"
                          ? Number(val)
                          : typeof v === "boolean"
                            ? val === "true"
                            : val;
                      setFilters({ ...filters, [k]: typed });
                      setEdited(true);
                    }}
                  />
                  <button
                    aria-label={`remove ${k}`}
                    onClick={() => {
                      const { [k]: _gone, ...rest } = filters;
                      void _gone;
                      setFilters(rest);
                      setEdited(true);
                    }}
                  >
                    <X className="size-3" />
                  </button>
                </span>
              ))
            ) : (
              <span className="text-muted-foreground">no filters</span>
            )}
            <AiBadge m={res} verifiedText="Filters validated ✓" />
          </div>
          {!res.mapped && !edited && (
            <div className="mt-2 rounded bg-muted px-3 py-2 text-[13px]">
              <p>{res.message}</p>
              {res.suggestions && (
                <ul className="mt-1 list-disc pl-5 text-muted-foreground">
                  {res.suggestions.map((x) => (
                    <li key={x}>{x}</li>
                  ))}
                </ul>
              )}
            </div>
          )}
          {edited ? (
            rerun.isError ? (
              <p className="mt-2 text-[13px] text-destructive">{(rerun.error as Error).message}</p>
            ) : rerun.data ? (
              <ResultTable rows={rerun.data.rows} total={rerun.data.total} />
            ) : null
          ) : (
            res.mapped && res.rows && <ResultTable rows={res.rows} total={res.total ?? 0} />
          )}
        </div>
      )}
    </Panel>
  );
}

// ------------------------------------------------------------------------------------- briefing
export function BriefingCard() {
  const { s } = useSignal();
  const [period, setPeriod] = useState<BriefingApi["period"]>("weekly");
  const scope = { dataset: s.dataset, asOf: s.asOf };
  const b = useBriefing(scope);
  return (
    <Panel
      title="AI portfolio briefing"
      sub="A 150-250 word executive summary written from the management and drift aggregates only (suppressed cells stay suppressed). Every number is checked against the aggregates."
      right={
        <div className="flex flex-wrap items-center gap-2">
        <select
          aria-label="Briefing period"
          className={selectCls}
          value={period}
          onChange={(e) => setPeriod(e.target.value as BriefingApi["period"])}
        >
          <option value="weekly">Weekly</option>
          <option value="monthly">Monthly</option>
        </select>
        <Button
          variant="unstyled"
          size="unstyled"
          className={btn}
          onClick={() => b.mutate(period)}
          disabled={b.isPending}
        >
          <Sparkles className="size-3.5" /> {b.isPending ? "Writing…" : "Generate briefing"}
        </Button>
        </div>
      }
    >
      {b.isError && <p className="text-[13px] text-destructive">{b.error.message}</p>}
      {b.data ? (
        <>
          <div className="space-y-2 whitespace-pre-line text-[14px] leading-relaxed">
            {b.data.briefing}
          </div>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            <AiBadge m={b.data} />
            <Button
              variant="unstyled"
              size="unstyled"
              className={btn}
              onClick={() => {
                const blob = new Blob(
                  [
                    `${b.data.briefing}\n\n(${b.data.label}${b.data.model ? `, ${b.data.model}` : ""}; ${s.dataset} ${b.data.as_of})\n`,
                  ],
                  { type: "text/plain" },
                );
                const a = document.createElement("a");
                a.href = URL.createObjectURL(blob);
                a.download = `signal-briefing-${s.dataset}-${b.data.as_of}.txt`;
                a.click();
                URL.revokeObjectURL(a.href);
              }}
            >
              Export as text
            </Button>
          </div>
        </>
      ) : (
        <p className="text-[13px] text-muted-foreground">Not generated yet.</p>
      )}
    </Panel>
  );
}

// ------------------------------------------------------------------------------------- segments
const FEATURE_LABEL: Record<string, string> = {
  recency: "Days since last activity",
  med_gap: "Usual gap (days)",
  iqr_gap: "Gap spread (days)",
  n_90: "Activities in 90 days",
  log_value_90: "log(1 + value, 90 days)",
  n_products: "Products held",
};
const cell = (c: { value: number | null; suppressed: boolean } | undefined) =>
  !c ? "—" : c.suppressed ? "<10" : (c.value ?? 0).toLocaleString("en-US");

export function SegmentsPanel() {
  const { s } = useSignal();
  const q = useSegments({ dataset: s.dataset, asOf: s.asOf });
  if (q.isLoading) return null;
  const d = q.data;
  if (!d?.available)
    return (
      <Panel title="Behavioural segments">
        <p className="text-[13px] text-muted-foreground">{d?.reason ?? "Not available."}</p>
      </Panel>
    );
  const actions = ["Help", "Service first", "Sell", "Investigate", "Wait"];
  return (
    <Panel
      title="Behavioural segments (k-means)"
      sub={`${d.label} k = ${d.k}, chosen by silhouette score on the train date ${d.train_date}; fitted there and applied unchanged to ${d.as_of}. Stability between the validation and test dates: adjusted Rand index ${d.stability?.adjusted_rand_index ?? "unavailable"}.`}
    >
      <div className="mb-2">
        <AiOnly>
          <AiBadge m={d.names_ai} verifiedText="Descriptions verified ✓" />
        </AiOnly>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-[13px]">
          <thead className="text-left text-muted-foreground">
            <tr>
              <th className="px-2 py-1">Segment</th>
              <th className="px-2 py-1 text-right">Customers</th>
              {d.features
                .filter((f) => f !== "log_value_90")
                .map((f) => (
                  <th key={f} className="px-2 py-1 text-right">
                    {FEATURE_LABEL[f] ?? f} (median)
                  </th>
                ))}
              <th className="px-2 py-1 text-right">
                {d.value_basis === "usd" ? "USD" : "Native"} activity, 90 days (median)
              </th>
              {actions.map((a) => (
                <th key={a} className="px-2 py-1 text-right">
                  {a}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {d.profiles
              .filter((p) => !p.size.suppressed)
              .map((p) => {
                const n = d.names.find((x) => x.segment === p.segment);
                return (
                  <tr key={p.segment} className="border-t border-border align-top">
                    <td className="px-2 py-1">
                      <div className="font-medium">{n?.title ?? `Segment ${p.segment}`}</div>
                      <div className="min-w-[30ch] max-w-[48ch] text-[12px] text-muted-foreground">
                        {n?.description}
                      </div>
                    </td>
                    <td className="tnum px-2 py-1 text-right">{cell(p.size)}</td>
                    {d.features
                      .filter((f) => f !== "log_value_90")
                      .map((f) => (
                        <td key={f} className="tnum px-2 py-1 text-right">
                          {p.median[f] ?? "—"}
                        </td>
                      ))}
                    <td className="tnum px-2 py-1 text-right">
                      {p.value_90_median?.toLocaleString("en-US") ?? "—"}
                    </td>
                    {actions.map((a) => (
                      <td key={a} className="tnum px-2 py-1 text-right">
                        {p.size.suppressed ? "—" : p.action_mix[a] ? cell(p.action_mix[a]) : "0"}
                      </td>
                    ))}
                  </tr>
                );
              })}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-[12px] text-muted-foreground">
        {d.profiles.some((p) => p.size.suppressed) &&
          `${d.profiles
            .filter((p) => p.size.suppressed)
            .map((p) => `Segment ${p.segment}`)
            .join(
              ", ",
            )} ${d.profiles.filter((p) => p.size.suppressed).length === 1 ? "has" : "have"} fewer than 10 customers at this date and ${d.profiles.filter((p) => p.size.suppressed).length === 1 ? "is" : "are"} not shown. `}
        Counts rounded to 5; groups under 10 customers suppressed. Silhouette by k:{" "}
        {Object.entries(d.silhouette_by_k)
          .map(([k, v]) => `${k}: ${v}`)
          .join(" · ")}
        . Titles and descriptions come from the train-date profiles, so a segment keeps its name on
        every date. Use the “Behavioural segment” filter on the worklist to list a segment.
      </p>
    </Panel>
  );
}

// ----------------------------------------------------------------------------------- AI quality
export function AiQualityPanel() {
  const role = useMe().data?.user.role;
  const q = useAiQuality(role === "supervisor");
  if (role !== "supervisor" || !q.data) return null;
  const d = q.data as Record<string, unknown>;
  const notRun = d["status"] === "not run";
  const gem = (d["gemini"] ?? {}) as Record<string, unknown>;
  const fb = (d["keyword_fallback"] ?? null) as Record<string, unknown> | null;
  const pct = (x: unknown) => (typeof x === "number" ? `${(x * 100).toFixed(1)}%` : "not run");
  return (
    <Panel
      title="AI quality"
      sub="Measured on a fixed set of 40 pseudonymised cases and 20 Ask SIGNAL questions (tests/ai_eval). Never estimated: if the live run has not happened, it says so."
    >
      {notRun ? (
        <p className="text-[13px]">Not run. {String(d["note"] ?? "")}</p>
      ) : (
        <div className="grid gap-2 text-[13px] sm:grid-cols-2">
          <div>
            Model: <b>{String(d["model"] ?? "—")}</b> · run{" "}
            {String(d["generated_at"] ?? "")
              .slice(0, 16)
              .replace("T", " ")}
          </div>
          <div>
            Gemini status: <b>{String(gem["status"] ?? "—")}</b>
          </div>
          <div>
            Case-note grounding pass rate: <b>{pct(gem["case_note_grounding_pass_rate"])}</b>
          </div>
          <div>
            Outreach banned-content violations:{" "}
            <b>{String(gem["outreach_violations"] ?? "not run")}</b>
          </div>
          <div>
            Fallback rate: <b>{pct(gem["fallback_rate"])}</b>
          </div>
          <div>
            Average latency:{" "}
            <b>
              {typeof gem["avg_latency_ms"] === "number"
                ? `${gem["avg_latency_ms"]} ms`
                : "not run"}
            </b>
          </div>
          <div>
            Ask SIGNAL exact-match (Gemini): <b>{pct(gem["ask_exact_match"])}</b>
          </div>
          {fb && (
            <div>
              Ask SIGNAL exact-match (keyword fallback, no AI): <b>{pct(fb["ask_exact_match"])}</b>
            </div>
          )}
        </div>
      )}
    </Panel>
  );
}
