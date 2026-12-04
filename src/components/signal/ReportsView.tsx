// Run 3: reports (with a picker, CSV and PDF via print), campaign lists, campaign leads and Ask SIGNAL for
// managers. Every figure comes from the report API, which reads engine outputs only.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, Printer, Sparkles } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { send, useIndex, useMe } from "@/lib/signal/api-client";
import { fmtIso } from "@/lib/signal/data";
import { usd } from "@/lib/signal/labels";
import { useSignal } from "@/lib/signal/store";
import { AiBadge, AiOnly } from "./AiPanels";
import { PageHead, Panel } from "./bits";

type Kind = "dormancy" | "revenue" | "worklist" | "highrisk" | "products" | "stages";
type Tab = Kind | "campaigns";
interface ReportApi {
  kind: Kind;
  title: string;
  subtitle: string;
  columns: { key: string; label: string; kind: "text" | "count" | "usd" | "pct" }[];
  rows: Record<string, string | number | null>[];
  totals: Record<string, string | number | null> | null;
  notes: string[];
  source: string;
}
interface Options {
  segments: string[];
  branches: string[];
  products?: string[];
  currencies: string[];
  months: string[];
  first_full_month: string | null;
}
const TITLES: Record<Kind, string> = {
  dormancy: "Dormancy trend",
  revenue: "Revenue at risk and lost",
  worklist: "Worklist summary",
  highrisk: "High-risk customers",
  products: "Products: who fits",
  stages: "Alert stages",
};
const sel = "h-9 min-w-0 rounded-md border border-input bg-card px-2 text-[13px]";

function useBase() {
  const { s } = useSignal();
  return `/api/v1/${encodeURIComponent(s.dataset)}/${encodeURIComponent(s.asOf)}`;
}
async function get<T>(url: string): Promise<T> {
  const r = await fetch(url, { credentials: "same-origin" });
  const j = (await r.json().catch(() => ({}))) as T & { error?: string };
  if (!r.ok) throw new Error(j.error ?? `failed (${r.status})`);
  return j;
}
export function useReportOptions() {
  const base = useBase();
  return useQuery({
    queryKey: ["report-options", base],
    queryFn: () => get<Options>(`${base}/reports/dormancy?options=1`),
  });
}

function fmt(v: string | number | null | undefined, kind: string) {
  if (v === null || v === undefined) return kind === "count" || kind === "usd" ? "<10" : "—";
  if (kind === "usd") return usd(v as number);
  if (kind === "pct") return `${((v as number) * 100).toFixed(1)}%`;
  if (kind === "count") return (v as number).toLocaleString("en-US");
  return String(v);
}

export function ReportTable({ r }: { r: ReportApi }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-[13px] tnum" data-testid="report-table">
        <thead>
          <tr className="border-b border-border text-left">
            {r.columns.map((c) => (
              <th
                key={c.key}
                className={`eyebrow py-2 pr-3 ${c.kind === "text" ? "" : "text-right"}`}
              >
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {[...r.rows, ...(r.totals ? [r.totals] : [])].map((row, i) => (
            <tr
              key={i}
              className={`border-b border-border/70 ${r.totals && i === r.rows.length ? "font-semibold" : ""}`}
            >
              {r.columns.map((c) => (
                <td key={c.key} className={`py-1.5 pr-3 ${c.kind === "text" ? "" : "text-right"}`}>
                  {fmt(row[c.key], c.kind)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function ReportsView() {
  const base = useBase();
  const { s } = useSignal();
  const role = useMe().data?.user.role;
  const opts = useReportOptions().data;
  const [tab, setTab] = useState<Tab>("dormancy");
  const kind: Kind = tab === "campaigns" ? "dormancy" : tab;
  const setKind = (k: Kind) => setTab(k);
  const marketing = role === "viewer" || role === "executive";
  const [f, setF] = useState<Record<string, string>>({});
  const [autoPrint, setAutoPrint] = useState(false);
  const qs = new URLSearchParams(Object.entries(f).filter(([, v]) => v)).toString();
  const q = useQuery({
    queryKey: ["report", base, kind, qs],
    queryFn: () => get<ReportApi>(`${base}/reports/${kind}${qs ? `?${qs}` : ""}`),
  });
  const set = (k: string, v: string) => setF({ ...f, [k]: v });
  // one click: the high-risk list for the chosen period, then the print window (choose "Save as PDF")
  useEffect(() => {
    if (autoPrint && kind === "highrisk" && q.data?.kind === "highrisk") {
      setAutoPrint(false);
      setTimeout(() => window.print(), 100);
    }
  }, [autoPrint, kind, q.data]);
  const pick = (k: string, label: string, list: string[] | undefined) => (
    <label className="flex min-w-0 flex-col gap-1 text-[12px]">
      {label}
      <select
        aria-label={label}
        className={sel}
        value={f[k] ?? ""}
        onChange={(e) => set(k, e.target.value)}
      >
        <option value="">All</option>
        {(list ?? []).map((v) => (
          <option key={v}>{v}</option>
        ))}
      </select>
    </label>
  );
  const months = (opts?.months ?? []).filter((m) => !opts?.first_full_month || m >= "0000");
  return (
    <div className="min-w-0 space-y-5">
      <PageHead
        num="Reports"
        title="Reports"
        sub={
          role === "viewer"
            ? "Totals for the whole bank, rounded; groups under 10 customers are not shown."
            : "Totals for your own customers."
        }
      />
      <div className="flex flex-wrap gap-2 print:hidden" role="tablist" aria-label="Report">
        {(Object.keys(TITLES) as Kind[]).map((k) => (
          <Button
            key={k}
            role="tab"
            aria-selected={tab === k}
            variant={tab === k ? "default" : "outline"}
            size="sm"
            onClick={() => setKind(k)}
          >
            {TITLES[k]}
          </Button>
        ))}
        {marketing && (
          <Button
            role="tab"
            aria-selected={tab === "campaigns"}
            variant={tab === "campaigns" ? "default" : "outline"}
            size="sm"
            onClick={() => setTab("campaigns")}
          >
            Campaign results
          </Button>
        )}
      </div>
      {tab === "campaigns" ? (
        <CampaignResultsTab />
      ) : (
        <>
          <div
            className="flex flex-wrap items-center gap-2 print:hidden"
            data-testid="highrisk-quick"
          >
            <Button
              size="sm"
              onClick={() => {
                setKind("highrisk");
                setAutoPrint(true);
              }}
            >
              <Printer className="size-4" /> High-risk PDF
            </Button>
            <span className="text-[12px] text-muted-foreground">
              {role === "viewer" || role === "executive"
                ? "One click: the high-risk totals for the period below, ready to save as PDF."
                : "One click: your high-risk customers for the period below, ready to save as PDF."}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-5 print:hidden">
            {(kind === "highrisk" || autoPrint) && (
              <label className="flex min-w-0 flex-col gap-1 text-[12px]">
                Period
                <select
                  aria-label="Period"
                  className={sel}
                  value={f["period"] ?? "monthly"}
                  onChange={(e) => set("period", e.target.value)}
                >
                  <option value="weekly">Weekly (reaching dormancy within 7 days)</option>
                  <option value="monthly">Monthly (within 30 days)</option>
                </select>
              </label>
            )}
            {pick("segment", "Segment", opts?.segments)}
            {pick("branch", "Branch", opts?.branches)}
            {kind === "dormancy" && pick("currency", "Currency", opts?.currencies)}
            {kind === "products" && pick("product", "Product", opts?.products)}
            {kind === "dormancy" && pick("from", "From month", months)}
            {kind === "dormancy" && pick("to", "To month", months)}
          </div>
          <Panel
            title={q.data ? `${q.data.title}: ${q.data.subtitle}` : TITLES[kind]}
            sub={`${s.dataset} · scoring date ${s.asOf}`}
            right={
              <div className="flex gap-2 print:hidden">
                <Button asChild variant="outline" size="sm">
                  <a
                    href={`${base}/reports/${kind}?${qs}${qs ? "&" : ""}format=csv`}
                    data-testid="report-csv"
                  >
                    <Download className="size-4" /> CSV
                  </a>
                </Button>
                <Button variant="outline" size="sm" onClick={() => window.print()}>
                  <Printer className="size-4" /> PDF
                </Button>
              </div>
            }
          >
            {q.isError ? (
              <p className="text-[13px] text-destructive">{(q.error as Error).message}</p>
            ) : !q.data ? (
              <p className="text-[13px] text-muted-foreground">Loading…</p>
            ) : (
              <>
                <ReportTable r={q.data} />
                <ul className="mt-3 space-y-1 text-[12px] text-muted-foreground">
                  {q.data.notes.map((n) => (
                    <li key={n}>{n}</li>
                  ))}
                  <li>Source: {q.data.source}</li>
                </ul>
              </>
            )}
          </Panel>
          <p className="text-[12px] text-muted-foreground print:hidden">
            PDF: choose "Save as PDF" in the print window. CSV opens in Excel.
          </p>
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------- campaigns
interface CampaignApi {
  id: string;
  name: string;
  note: string;
  criteria: Record<string, string>;
  created_by: string;
  created_at: string;
  active: boolean;
  channel?: "call" | "message" | "email";
  message?: string;
  size: { value: number | null; suppressed: boolean } | null;
}
const CHANNEL_TEXT: Record<string, string> = {
  call: "Phone call",
  message: "Message (SMS or WhatsApp)",
  email: "Email",
};
interface LeadApi {
  pid: string;
  campaigns: string[];
  person: { display_name?: string | null; branch?: string | null } | null;
  money: { estimated_revenue_usd: number | null; tier: string | null } | null;
  alert: { stage: string } | null;
}
const critText = (c: Record<string, string>) =>
  Object.entries(c)
    .map(([k, v]) => `${k} ${v}`)
    .join(" · ");

/** Marketing Head: create campaign lists by criteria and send them to Relationship Managers as leads. */
export function CampaignsPanel() {
  const base = useBase();
  const qc = useQueryClient();
  const opts = useReportOptions().data;
  const list = useQuery({
    queryKey: ["campaigns", base],
    queryFn: () => get<{ campaigns: CampaignApi[] }>(`${base}/campaigns`),
  });
  const [name, setName] = useState("");
  const [note, setNote] = useState("");
  const [crit, setCrit] = useState<Record<string, string>>({});
  const { s } = useSignal();
  const dates = (useIndex().data?.datasets.find((d) => d.name === s.dataset)?.dates ?? [])
    .map((d) => d.as_of)
    .filter((d) => d <= s.asOf);
  const [start, setStart] = useState("");
  const [channel, setChannel] = useState("");
  const [message, setMessage] = useState("");
  const create = useMutation({
    mutationFn: () =>
      send(`${base}/campaigns`, {
        name: name.trim(),
        note: note.trim(),
        criteria: Object.fromEntries(Object.entries(crit).filter(([, v]) => v)),
        ...(start ? { launch_as_of: start } : {}),
        ...(channel ? { channel } : {}),
        ...(message.trim() ? { message: message.trim() } : {}),
      }),
    onSuccess: () => {
      toast.success("Campaign sent to Relationship Managers as leads");
      setStart("");
      setChannel("");
      setMessage("");
      setName("");
      setNote("");
      setCrit({});
      void qc.invalidateQueries({ queryKey: ["campaigns"] });
    },
    onError: (e) => toast.error(e.message),
  });
  const [open, setOpen] = useState("");
  const close = useMutation({
    mutationFn: (id: string) => send(`${base}/campaigns/${encodeURIComponent(id)}/close`),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["campaigns"] }),
  });
  const pick = (k: string, label: string, values: string[]) => (
    <label className="flex min-w-0 flex-col gap-1 text-[12px]">
      {label}
      <select
        aria-label={`Campaign ${label}`}
        className={sel}
        value={crit[k] ?? ""}
        onChange={(e) => setCrit({ ...crit, [k]: e.target.value })}
      >
        <option value="">Any</option>
        {values.map((v) => (
          <option key={v}>{v}</option>
        ))}
      </select>
    </label>
  );
  return (
    <Panel
      title="Campaign lists"
      sub="Choose who a campaign is for. Relationship Managers see the matching customers in their own portfolio as leads; you see only how many. A random 10% is held back as a control group so the results can be measured. Nobody is contacted automatically."
    >
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        {pick("segment", "Segment", opts?.segments ?? [])}
        {pick("branch", "Branch", opts?.branches ?? [])}
        {pick("tier", "Value tier", ["High", "Mid", "Standard"])}
        {pick("stage", "Alert stage", ["Early warning", "At risk", "Dormant"])}
        {(opts?.products?.length ?? 0) > 0 && pick("product", "Product it fits", opts!.products!)}
      </div>
      <div className="mt-3 flex flex-col gap-2 md:flex-row">
        <select
          aria-label="Campaign channel"
          title="How you suggest staff reach these customers. Staff make the contact themselves; SIGNAL sends nothing."
          className={`${sel} md:w-56`}
          value={channel}
          onChange={(e) => setChannel(e.target.value)}
        >
          <option value="">Suggested channel: any</option>
          {Object.entries(CHANNEL_TEXT).map(([k, v]) => (
            <option key={k} value={k}>
              Suggest: {v}
            </option>
          ))}
        </select>
        <textarea
          aria-label="Suggested message"
          rows={2}
          maxLength={600}
          placeholder="Suggested wording for staff (optional): what to say or write. Staff use their own words and send it themselves."
          className="min-w-0 flex-1 rounded-md border border-input bg-card px-2 py-1.5 text-[13px]"
          value={message}
          onChange={(e) => setMessage(e.target.value)}
        />
      </div>
      <div className="mt-3 flex flex-col gap-2 md:flex-row">
        <input
          aria-label="Campaign name"
          placeholder="Campaign name, e.g. SME win-back, December"
          className={`${sel} md:w-80`}
          value={name}
          maxLength={80}
          onChange={(e) => setName(e.target.value)}
        />
        {dates.length > 1 && (
          <select
            aria-label="Campaign start"
            title="The data date the campaign started on. Results compare it with the latest data."
            className={`${sel} md:w-56`}
            value={start || s.asOf}
            onChange={(e) => setStart(e.target.value === s.asOf ? "" : e.target.value)}
          >
            {dates
              .slice()
              .reverse()
              .map((d) => (
                <option key={d} value={d}>
                  {d === s.asOf
                    ? `Starts now (data of ${fmtIso(d)})`
                    : `Started on data of ${fmtIso(d)}`}
                </option>
              ))}
          </select>
        )}
        <input
          aria-label="Campaign note"
          placeholder="Note for Relationship Managers (optional)"
          className={`${sel} flex-1`}
          value={note}
          maxLength={300}
          onChange={(e) => setNote(e.target.value)}
        />
        <Button
          size="sm"
          disabled={
            name.trim().length < 3 || !Object.values(crit).some(Boolean) || create.isPending
          }
          onClick={() => create.mutate()}
        >
          Send as leads
        </Button>
      </div>
      <ul className="mt-4 divide-y divide-border text-[13px]" data-testid="campaign-list">
        {(list.data?.campaigns ?? [])
          .slice()
          .reverse()
          .map((c) => (
            <li key={c.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
              <span className="font-medium">{c.name}</span>
              <span className="text-muted-foreground">{critText(c.criteria)}</span>
              <span className="tnum">
                {c.active
                  ? c.size?.suppressed
                    ? "<10 customers"
                    : `${c.size?.value?.toLocaleString("en-US")} customers`
                  : "closed"}
              </span>
              <span className="ml-auto flex gap-2">
                <Button
                  size="sm"
                  variant={open === c.id ? "default" : "outline"}
                  onClick={() => setOpen(open === c.id ? "" : c.id)}
                >
                  Results
                </Button>
                {c.active && (
                  <Button size="sm" variant="outline" onClick={() => close.mutate(c.id)}>
                    Close
                  </Button>
                )}
              </span>
              {open === c.id && (
                <div className="mt-2 w-full">
                  <CampaignResults id={c.id} />
                </div>
              )}
            </li>
          ))}
        {list.data && list.data.campaigns.length === 0 && (
          <li className="py-2 text-muted-foreground">No campaigns yet.</li>
        )}
      </ul>
    </Panel>
  );
}

/** Relationship and Branch Managers: customers from Marketing campaigns in their own portfolio. */
export function LeadsPanel({ onOpen }: { onOpen: (pid: string) => void }) {
  const base = useBase();
  const q = useQuery({
    queryKey: ["leads", base],
    queryFn: () => get<{ campaigns: CampaignApi[]; leads: LeadApi[] }>(`${base}/campaigns?leads=1`),
  });
  const active = (q.data?.campaigns ?? []).filter((c) => c.active);
  if (!active.length) return null;
  return (
    <Panel
      title="Campaign leads"
      sub={`From Marketing: ${active.map((c) => c.name).join(", ")}. Contact them when it suits the customer; SIGNAL never contacts anyone.`}
    >
      {active.some((c) => c.note || c.message || c.channel) && (
        <ul className="mb-3 space-y-2 text-[13px]" data-testid="campaign-guidance">
          {active
            .filter((c) => c.note || c.message || c.channel)
            .map((c) => (
              <li key={c.id} className="rounded-md border border-border bg-muted/40 px-3 py-2">
                <b>{c.name}</b>
                {c.channel ? ` · suggested: ${CHANNEL_TEXT[c.channel]!.toLowerCase()}` : ""}
                {c.note ? <span className="text-muted-foreground"> · {c.note}</span> : null}
                {c.message && (
                  <div className="mt-1 flex flex-wrap items-start gap-2">
                    <p className="min-w-0 flex-1 italic">“{c.message}”</p>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        void navigator.clipboard?.writeText(c.message!);
                        toast.success("Wording copied. Send it yourself, then record the contact.");
                      }}
                    >
                      Copy wording
                    </Button>
                  </div>
                )}
              </li>
            ))}
        </ul>
      )}
      <ul className="divide-y divide-border" data-testid="campaign-leads">
        {(q.data?.leads ?? []).slice(0, 15).map((l) => (
          <li key={l.pid}>
            <button
              type="button"
              onClick={() => onOpen(l.pid)}
              className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 py-2 text-left text-[13px] hover:bg-accent/40"
            >
              <span className="min-w-[140px] font-medium">{l.person?.display_name || l.pid}</span>
              {l.campaigns.map((n) => (
                <span
                  key={n}
                  className="rounded bg-gold-soft px-1.5 py-0.5 text-[11px] text-gold-ink"
                >
                  {n}
                </span>
              ))}
              <span className="text-muted-foreground">{l.alert?.stage ?? ""}</span>
              <span className="ml-auto tnum">{usd(l.money?.estimated_revenue_usd)} / year</span>
            </button>
          </li>
        ))}
        {q.data && q.data.leads.length === 0 && (
          <li className="py-2 text-[13px] text-muted-foreground">None of your customers match.</li>
        )}
      </ul>
    </Panel>
  );
}

// ---------------------------------------------------------------------------- Ask SIGNAL (managers)
interface AskApi {
  question: string;
  refused: boolean;
  answer: string;
  report?: ReportApi;
  figures_from?: string;
  customer_note?: string | null;
  source?: "ai" | "template";
  verified?: boolean;
  model?: string | null;
  label?: string;
  fallback_reason?: string | null;
  cached?: boolean;
}
export function AskReportsPanel() {
  const base = useBase();
  const [question, setQuestion] = useState("");
  const m = useMutation({
    mutationFn: (q: string) => send<AskApi>(`${base}/ai/ask-reports`, { question: q }),
    onError: (e) => toast.error(e.message),
  });
  const examples = [
    "How is churn into dormancy moving for SME customers?",
    "How much fee revenue is at risk in Harare Main?",
    "How many customers should we contact this week?",
  ];
  return (
    <AiOnly>
      <Panel
        title="Ask SIGNAL"
        sub="Ask in your own words. The answer is read from a report, and the report is shown below it."
      >
        <form
          className="flex flex-col gap-2 md:flex-row"
          onSubmit={(e) => {
            e.preventDefault();
            if (question.trim().length >= 3) m.mutate(question.trim());
          }}
        >
          <input
            aria-label="Question"
            className={`${sel} flex-1`}
            value={question}
            maxLength={300}
            placeholder={examples[0]}
            onChange={(e) => setQuestion(e.target.value)}
          />
          <Button type="submit" size="sm" disabled={m.isPending}>
            <Sparkles className="size-4" /> {m.isPending ? "Thinking…" : "Ask"}
          </Button>
        </form>
        <div className="mt-2 flex flex-wrap gap-2">
          {examples.map((x) => (
            <button
              key={x}
              type="button"
              className="rounded-full border border-border px-2.5 py-1 text-[12px] text-muted-foreground hover:bg-accent"
              onClick={() => {
                setQuestion(x);
                m.mutate(x);
              }}
            >
              {x}
            </button>
          ))}
        </div>
        {m.data && (
          <div className="mt-4 space-y-2" data-testid="ask-answer">
            <p className="text-[14px] leading-relaxed">{m.data.answer}</p>
            {m.data.customer_note && (
              <p className="text-[12px] text-muted-foreground">{m.data.customer_note}</p>
            )}
            {!m.data.refused && m.data.source && (
              <AiBadge
                m={{
                  source: m.data.source,
                  verified: !!m.data.verified,
                  model: m.data.model ?? null,
                  label: m.data.label ?? "",
                  fallback_reason: m.data.fallback_reason ?? null,
                  cached: !!m.data.cached,
                }}
                verifiedText="Figures from the report ✓"
              />
            )}
            {m.data.report && (
              <>
                <ReportTable r={m.data.report} />
                <p className="text-[11px] text-muted-foreground">{m.data.figures_from}</p>
              </>
            )}
          </div>
        )}
      </Panel>
    </AiOnly>
  );
}

// ---------------------------------------------------------------------------------- campaign results
type CellApi = { value: number | null; suppressed: boolean };
interface ResultsApi {
  status: "ok" | "waiting" | "no_launch_date" | "unavailable";
  message?: string;
  later_dates?: string[];
  launch_as_of?: string;
  results_as_of?: string;
  days?: number;
  targeted?: CellApi;
  tracked?: CellApi;
  back?: CellApi;
  rate?: number | null;
  control?: CellApi;
  control_tracked?: CellApi;
  control_rate?: number | null;
  holdout_pct?: number;
  lift_points?: number | null;
  revenue_back_usd?: number | null;
  simulated?: boolean;
  follow_up?: {
    contacted: CellApi;
    contacted_rate: number | null;
    not_contacted: CellApi;
    not_contacted_rate: number | null;
    offers_proposed: CellApi;
    offers_approved: CellApi;
    by_outcome?: { outcome: string; label: string; customers: CellApi }[];
  };
  by_stage?: {
    stage: string;
    customers: CellApi;
    back: CellApi;
    rate: number | null;
    control_rate: number | null;
  }[];
  notes?: string[];
}
const n = (c: CellApi | undefined) =>
  !c ? "—" : c.suppressed ? "<10" : (c.value ?? 0).toLocaleString("en-US");
const pct = (r: number | null | undefined) => (r == null ? "—" : `${r.toFixed(1)}%`);

function Tile({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="min-w-0 rounded-lg border border-border bg-card px-4 py-3">
      <div className="eyebrow">{label}</div>
      <div className="mt-1 text-[22px] font-semibold text-primary tnum leading-tight">{value}</div>
      {note && <div className="mt-0.5 text-[12px] text-muted-foreground">{note}</div>}
    </div>
  );
}

/** What happened to one campaign's customers by a later data date. Every figure comes from the results API. */
export function CampaignResults({ id, compact = false }: { id: string; compact?: boolean }) {
  const base = useBase();
  const { set } = useSignal();
  const q = useQuery({
    queryKey: ["campaign-results", base, id],
    queryFn: () => get<ResultsApi>(`${base}/campaigns/${encodeURIComponent(id)}/results`),
  });
  const r = q.data;
  if (q.isError)
    return <p className="text-[13px] text-destructive">{(q.error as Error).message}</p>;
  if (!r) return <p className="text-[13px] text-muted-foreground">Loading…</p>;
  if (r.status !== "ok")
    return (
      <div
        className="rounded-lg bg-muted px-4 py-3 text-[13px]"
        data-testid="campaign-results-waiting"
      >
        <p>{r.message}</p>
        {r.status === "waiting" && (r.later_dates?.length ?? 0) > 0 && (
          <Button size="sm" className="mt-2" onClick={() => set({ asOf: r.later_dates!.at(-1)! })}>
            Show results on {r.later_dates!.at(-1)}
          </Button>
        )}
      </div>
    );
  const f = r.follow_up!;
  const lift = r.lift_points;
  if (compact)
    return (
      <div className="grid gap-2 sm:grid-cols-2">
        <Tile
          label="Campaign group returned"
          value={pct(r.rate)}
          note={`${n(r.back)} of ${n(r.tracked)} within ${r.days} days${r.simulated ? " · Simulated" : ""}`}
        />
        <Tile label="Control group returned" value={pct(r.control_rate)} note={r.simulated ? "Simulated" : "30-day comparison"} />
      </div>
    );
  return (
    <div className="space-y-4" data-testid="campaign-results">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Tile
          label="Customers in the campaign"
          value={n(r.targeted)}
          note={`on ${r.launch_as_of}; ${n(r.control)} held back as a control group`}
        />
        <Tile
          label="Campaign group: transacted again"
          value={pct(r.rate)}
          note={`${n(r.back)} of ${n(r.tracked)} within ${r.days} days`}
        />
        <Tile
          label="Control group: transacted again"
          value={pct(r.control_rate)}
          note={`${n(r.control_tracked)} customers not given to staff`}
        />
        <Tile
          label="Difference from control group"
          value={lift == null ? "—" : `${lift >= 0 ? "+" : ""}${lift.toFixed(1)} points`}
          note={
            lift == null
              ? "control group too small to compare"
              : lift > 0
                ? "more came back than in the control group"
                : lift < 0
                  ? "fewer came back than in the control group"
                  : "same as the control group"
          }
        />
        <Tile
          label="Revenue from customers who returned"
          value={r.revenue_back_usd == null ? "—" : usd(r.revenue_back_usd)}
          note={r.simulated ? "Estimated yearly fee revenue · Simulated" : "Estimated yearly fee revenue"}
        />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="min-w-0">
          <div className="eyebrow mb-1.5">By alert stage on the launch date</div>
          <div className="overflow-x-auto">
            <table className="w-full text-[13px] tnum" data-testid="campaign-results-stages">
              <thead>
                <tr className="border-b border-border text-left">
                  <th className="eyebrow py-2 pr-3">Stage</th>
                  <th className="eyebrow py-2 pr-3 text-right">Customers</th>
                  <th className="eyebrow py-2 pr-3 text-right">Transacted again</th>
                  <th className="eyebrow py-2 pr-3 text-right">Rate</th>
                  <th className="eyebrow py-2 text-right">Control group</th>
                </tr>
              </thead>
              <tbody>
                {(r.by_stage ?? []).map((x) => (
                  <tr key={x.stage} className="border-b border-border/70 last:border-0">
                    <td className="py-1.5 pr-3">{x.stage}</td>
                    <td className="py-1.5 pr-3 text-right">{n(x.customers)}</td>
                    <td className="py-1.5 pr-3 text-right">{n(x.back)}</td>
                    <td className="py-1.5 pr-3 text-right">{pct(x.rate)}</td>
                    <td className="py-1.5 text-right">{pct(x.control_rate)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
        <div className="min-w-0 text-[13px]">
          <div className="eyebrow mb-1.5">Staff follow-up</div>
          <ul className="space-y-1.5" data-testid="campaign-results-followup">
            <li>
              Contacted by staff (a decision recorded): <b className="tnum">{n(f.contacted)}</b>, of
              whom <b>{pct(f.contacted_rate)}</b> transacted again.
            </li>
            <li>
              Not contacted: <b className="tnum">{n(f.not_contacted)}</b>, of whom{" "}
              <b>{pct(f.not_contacted_rate)}</b> transacted again.
            </li>
            {(f.by_outcome ?? []).some((o) => !o.customers.suppressed && o.customers.value) && (
              <li>
                Outcomes recorded:{" "}
                {(f.by_outcome ?? [])
                  .filter((o) => !o.customers.suppressed && o.customers.value)
                  .map((o) => `${o.label.toLowerCase()} ${n(o.customers)}`)
                  .join(" · ")}
                .
              </li>
            )}
            <li>
              Product offers proposed: <b className="tnum">{n(f.offers_proposed)}</b> · approved by
              a Branch Manager: <b className="tnum">{n(f.offers_approved)}</b>.
            </li>
          </ul>
        </div>
      </div>
      <ul className="space-y-1 text-[12px] text-muted-foreground">
        {(r.notes ?? []).map((x) => (
          <li key={x}>{x}</li>
        ))}
      </ul>
    </div>
  );
}

/** Reports tab for Marketing and Head Office: pick a campaign and see how it went. */
function CampaignResultsTab() {
  const base = useBase();
  const list = useQuery({
    queryKey: ["campaigns", base],
    queryFn: () => get<{ campaigns: CampaignApi[] }>(`${base}/campaigns`),
  });
  const cs = (list.data?.campaigns ?? []).slice().reverse();
  const [id, setId] = useState("");
  const pickId = id || cs[0]?.id || "";
  return (
    <Panel
      title="Campaign results"
      sub="How many of a campaign's customers transacted again by a later data date, compared with a control group: a random 10% of the same customers who were held back."
      right={
        cs.length > 0 ? (
          <select
            aria-label="Campaign"
            className={sel}
            value={pickId}
            onChange={(e) => setId(e.target.value)}
          >
            {cs.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
                {c.active ? "" : " (closed)"}
              </option>
            ))}
          </select>
        ) : null
      }
    >
      {!list.data ? (
        <p className="text-[13px] text-muted-foreground">Loading…</p>
      ) : pickId ? (
        <CampaignResults id={pickId} />
      ) : (
        <p className="text-[13px] text-muted-foreground">
          No campaigns yet. Create one on the Overview under Campaign lists.
        </p>
      )}
    </Panel>
  );
}
