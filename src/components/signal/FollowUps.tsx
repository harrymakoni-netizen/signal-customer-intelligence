// Customer contact log and scoped win-back totals.
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { send, useMe, useOutreach } from "@/lib/signal/api-client";
import { usd } from "@/lib/signal/labels";
import { useSignal } from "@/lib/signal/store";
import { AiBadge } from "./AiPanels";
import { CampaignResults } from "./ReportsView";
import { Panel } from "./bits";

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
const isoIn = (days: number) =>
  new Date(Date.now() + 7_200_000 + days * 86_400_000).toISOString().slice(0, 10);
const nice = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });

interface Item {
  id: string;
  pid: string;
  channel: string;
  channel_label: string;
  outcome: string;
  outcome_label: string;
  note: string;
  campaign: string | null;
  next_follow_up: string | null;
  done: boolean;
  by: string;
  created_at: string;
  contacted_at_cat: string;
  message_text: string;
  simulated: boolean;
  outside_contact_limits: string[];
  responded: boolean;
  return_status: "returned" | "pending" | "not_returned" | "unavailable";
  returned_on: string | null;
}
interface CustomerApi {
  follow_ups: Item[];
  channels: { value: string; label: string }[];
  outcomes: { value: string; label: string }[];
  note: string;
  contact_limits: {
    quiet_start: string;
    quiet_end: string;
    days_between_contacts: number;
    timezone: string;
  };
  send_blocked_reasons: string[];
}
const contactDate = (at: string) => `${nice(at.slice(0, 10))} ${at.slice(11, 16)} CAT`;
const returnLabel: Record<Item["return_status"], string> = {
  returned: "Returned",
  pending: "Return pending",
  not_returned: "No return in the window",
  unavailable: "Return data unavailable",
};

/** On the customer profile: what has been tried, and a short form to record the next contact. */
export function ContactLog({ pid, campaign, customerName }: { pid: string; campaign?: string; customerName?: string }) {
  const base = useBase();
  const { s } = useSignal();
  const canOptOut = useMe().data?.user.role === "rm";
  const draft = useOutreach({ dataset: s.dataset, asOf: s.asOf }, pid);
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["followups", base, pid],
    queryFn: () => get<CustomerApi>(`${base}/followups/customer/${encodeURIComponent(pid)}`),
  });
  const [channel, setChannel] = useState("sms");
  const [outcome, setOutcome] = useState("reached");
  const [note, setNote] = useState("");
  const [message, setMessage] = useState("");
  const [contactedAt, setContactedAt] = useState("");
  const [sendError, setSendError] = useState("");
  const [next, setNext] = useState("");
  const [busy, setBusy] = useState(false);
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ["followups"] });
    void qc.invalidateQueries({ queryKey: ["followups-due"] });
    void qc.invalidateQueries({ queryKey: ["followups-winback"] });
    void qc.invalidateQueries({ queryKey: ["followups-summary"] });
    void qc.invalidateQueries({ queryKey: ["campaign-results"] });
  };
  const messageChannel = channel === "whatsapp" ? "whatsapp" : "sms";
  const draftMessage = () => {
    setSendError("");
    if (channel !== "whatsapp") setChannel("sms");
    draft.mutate(
      { language: "en", channel: messageChannel },
      { onSuccess: (r) => setMessage(r.draft), onError: (error) => setSendError(error.message) },
    );
  };
  const save = async (simulated: boolean) => {
    setBusy(true);
    setSendError("");
    try {
      const result = await send<{ follow_up: Item }>(`${base}/followups`, {
        pid,
        channel: simulated ? messageChannel : channel,
        outcome: simulated ? "sent" : outcome,
        note: simulated ? "" : note.trim(),
        message_text: message.trim(),
        ...(simulated
          ? { simulated }
          : contactedAt
            ? { contacted_at: `${contactedAt}:00+02:00` }
            : {}),
        ...(!simulated && next ? { next_follow_up: next } : {}),
        ...(campaign ? { campaign } : {}),
      });
      if (simulated) toast.success("Simulated message logged.");
      else if (result.follow_up.outside_contact_limits.length)
        toast.success("Contact saved and flagged as outside contact limits.");
      else toast.success(next ? `Saved. Follow-up on ${nice(next)}.` : "Contact saved.");
      setMessage("");
      setNote("");
      setNext("");
      setContactedAt("");
      draft.reset();
      refresh();
    } catch (e) {
      setSendError((e as Error).message);
      if (simulated) refresh();
    } finally {
      setBusy(false);
    }
  };
  const done = async (id: string) => {
    try {
      await send(`${base}/followups/${encodeURIComponent(id)}/done`);
      refresh();
    } catch (e) {
      toast.error((e as Error).message);
    }
  };
  const history = q.data?.follow_ups ?? [];
  const open = history.find((x) => !x.done && x.next_follow_up);
  return (
    <Panel title={customerName ? `Contact ${customerName}` : "Contact log"} sub="Log a contact you already made or send a simulated message.">
      <div data-testid="contact-log">
        {open && (
          <p className="mb-3 flex flex-wrap items-center gap-2 rounded-md border border-primary/30 bg-primary/5 px-3 py-2 text-[13px]">
            <span>
              Follow-up due <b>{nice(open.next_follow_up!)}</b> ({open.channel_label.toLowerCase()})
            </span>
            <Button
              size="sm"
              variant="outline"
              className="ml-auto"
              onClick={() => void done(open.id)}
            >
              Mark as done
            </Button>
          </p>
        )}
        <div className="max-w-56">
          <label className="flex flex-col gap-1 text-[12px]">
            Contact channel
            <select
              aria-label="Contact channel"
              className={sel}
              value={channel}
              onChange={(e) => setChannel(e.target.value)}
            >
              {(q.data?.channels ?? []).map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </select>
          </label>
        </div>
        <label className="mt-3 flex flex-col gap-1 text-[12px]">
          Message text (up to 600 characters)
          <textarea
            className="w-full rounded-md border border-input bg-card px-2 py-1.5 text-[13px]"
            rows={3}
            maxLength={600}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
          />
        </label>
        {draft.data && <AiBadge m={draft.data} verifiedText="Content checks passed" />}
        {q.data && (
          <p className="mt-2 text-[13px] text-muted-foreground">
            Simulated sends respect opt-outs, quiet hours from {q.data.contact_limits.quiet_start}{" "}
            to {q.data.contact_limits.quiet_end} CAT, and a{" "}
            {q.data.contact_limits.days_between_contacts}-day gap between contacts.
          </p>
        )}
        {q.data?.send_blocked_reasons.map((reason) => (
          <p className="mt-1 text-[13px] text-destructive" key={reason}>
            {reason}
          </p>
        ))}
        <div className="mt-2 flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={!q.data || busy || draft.isPending}
            onClick={draftMessage}
          >
            {draft.isPending ? "Drafting…" : "Draft message"}
          </Button>
          <Button
            size="sm"
            disabled={busy || !q.data || !message.trim() || q.data.send_blocked_reasons.length > 0}
            onClick={() => void save(true)}
          >
            Send simulated message
          </Button>
        </div>
        {sendError && (
          <p role="alert" className="mt-2 text-[13px] text-destructive">
            {sendError}
          </p>
        )}
        <h3 className="mt-5 text-sm font-semibold">Log a contact you already made</h3>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <label className="flex flex-col gap-1 text-[12px]">
            What happened
            <select
              aria-label="Contact outcome"
              className={sel}
              value={outcome}
              onChange={(e) => setOutcome(e.target.value)}
            >
              {(q.data?.outcomes ?? [])
                .filter((c) => canOptOut || c.value !== "opt_out")
                .map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
            </select>
          </label>
          <label className="col-span-2 flex flex-col gap-1 text-[12px]">
            Follow up on (optional)
            <span className="flex flex-wrap gap-2">
              <input
                aria-label="Follow-up date"
                type="date"
                min={isoIn(0)}
                className={sel}
                value={next}
                onChange={(e) => setNext(e.target.value)}
              />
              {[
                ["Tomorrow", 1],
                ["In 3 days", 3],
                ["In a week", 7],
              ].map(([l, d]) => (
                <Button
                  key={l as string}
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setNext(isoIn(d as number))}
                >
                  {l}
                </Button>
              ))}
            </span>
          </label>
        </div>
        <label className="mt-3 flex flex-col gap-1 text-[12px]">
          Contact time (CAT, optional for past contacts)
          <input
            type="datetime-local"
            className={sel}
            value={contactedAt}
            onChange={(e) => setContactedAt(e.target.value)}
          />
        </label>
        <textarea
          aria-label="Contact note"
          placeholder="What was said, in a sentence or two (optional)"
          maxLength={500}
          rows={2}
          className="mt-3 w-full rounded-md border border-input bg-card px-2 py-1.5 text-[13px]"
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <Button size="sm" disabled={busy || !q.data} onClick={() => void save(false)}>
            Log contact already made
          </Button>
          <span className="text-[12px] text-muted-foreground">{q.data?.note}</span>
        </div>
        <ul className="mt-4 divide-y divide-border text-[13px]" data-testid="contact-history">
          {history.map((x) => (
            <li key={x.id} className="py-2">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
                <b>{x.channel_label}</b>
                <span>{x.outcome_label}</span>
                {x.simulated && <b>Simulated</b>}
                {x.responded && <span>Responded</span>}
                <span>
                  {returnLabel[x.return_status]}
                  {x.returned_on ? ` · ${nice(x.returned_on)}` : ""}
                </span>
                {x.campaign && (
                  <span className="rounded bg-gold-soft px-1.5 py-0.5 text-[11px] text-gold-ink">
                    {x.campaign}
                  </span>
                )}
                <span className="ml-auto text-muted-foreground">
                  {contactDate(x.contacted_at_cat)} · {x.by}
                </span>
              </div>
              {x.message_text && <p className="mt-0.5 text-muted-foreground">{x.message_text}</p>}
              {x.note && <p className="mt-0.5 text-muted-foreground">{x.note}</p>}
              {x.outside_contact_limits.length > 0 && (
                <p className="mt-0.5 text-destructive">
                  Outside contact limits. {x.outside_contact_limits.join(" ")}
                </p>
              )}
              {x.next_follow_up && (
                <p className="mt-0.5 text-[12px] text-muted-foreground">
                  Follow-up {x.done ? "done" : "due"}: {nice(x.next_follow_up)}
                </p>
              )}
            </li>
          ))}
          {q.data && history.length === 0 && (
            <li className="py-2 text-muted-foreground">No contact recorded yet.</li>
          )}
        </ul>
      </div>
    </Panel>
  );
}

interface DueApi {
  today: string;
  total: number;
  overdue: number;
  follow_ups: (Item & { overdue: boolean; person: { display_name?: string | null } | null })[];
}

/** On the Relationship and Branch Manager home screens: open follow-ups, soonest first. */
export function FollowUpsDue({ onOpen }: { onOpen: (pid: string) => void }) {
  const base = useBase();
  const q = useQuery({
    queryKey: ["followups-due", base],
    queryFn: () => get<DueApi>(`${base}/followups?view=due`),
  });
  if (!q.data || q.data.total === 0) return null;
  return (
    <Panel
      title={`Follow-ups due${q.data.overdue ? ` · ${q.data.overdue} overdue` : ""}`}
      sub="Customers you promised to contact again, soonest first."
    >
      <ul className="divide-y divide-border" data-testid="followups-due">
        {q.data.follow_ups.slice(0, 10).map((x) => (
          <li key={x.id}>
            <button
              type="button"
              onClick={() => onOpen(x.pid)}
              className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 py-2 text-left text-[13px] hover:bg-accent/40"
            >
              <span className="min-w-[140px] font-medium">{x.person?.display_name || x.pid}</span>
              <span className={x.overdue ? "font-medium text-destructive" : ""}>
                {x.overdue ? "Overdue: " : ""}
                {nice(x.next_follow_up!)}
              </span>
              <span className="text-muted-foreground">
                {x.channel_label} · last: {x.outcome_label}
                {x.simulated ? " · Simulated" : ""}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

interface Metric {
  value: number | null;
  suppressed: boolean;
}
interface WinBackApi {
  contacted: Metric;
  returned: Metric;
  yearly_fee_usd: Metric;
  observed_through: string | null;
  winback_available: boolean;
  simulated: boolean;
}
interface WinBackListApi extends WinBackApi {
  contacts: (Item & { display_name: string | null })[];
}
interface SummaryApi extends WinBackApi {
  total: { value: number | null; suppressed: boolean };
  by_channel: Record<string, { value: number | null; suppressed: boolean }>;
  by_outcome: Record<string, { value: number | null; suppressed: boolean }>;
  channel_labels: Record<string, string>;
  outcome_labels: Record<string, string>;
  note: string;
}
const cell = (c?: { value: number | null; suppressed: boolean }) =>
  c?.suppressed ? "<10" : (c?.value?.toLocaleString("en-US") ?? "Unavailable");

function WinBackFigures({ data }: { data: WinBackApi }) {
  const revenue = data.yearly_fee_usd;
  const metrics = [
    ["Contacted", cell(data.contacted)],
    ["Returned", cell(data.returned)],
    [
      "Revenue from customers who returned",
      revenue.suppressed ? "Hidden" : revenue.value === null ? "Unavailable" : usd(revenue.value),
    ],
  ];
  return (
    <>
      {data.simulated && <p className="mb-2 text-sm font-medium">Simulated</p>}
      <dl className="grid gap-3 sm:grid-cols-3">
        {metrics.map(([label, value]) => (
          <div key={label} className="rounded-md border border-border p-3">
            <dt className="text-sm text-muted-foreground">{label}</dt>
            <dd className="mt-1 text-lg font-semibold tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-2 text-xs text-muted-foreground">
        Revenue is estimated yearly fees. Return window: 30 days after contact.
        {data.observed_through && ` Data through ${nice(data.observed_through)}.`}
      </p>
    </>
  );
}

function ContactCampaignComparison() {
  const base = useBase();
  const q = useQuery({
    queryKey: ["campaigns", base],
    queryFn: () =>
      get<{ campaigns: { id: string; name: string; holdout_pct?: number }[] }>(`${base}/campaigns`),
  });
  const campaigns = q.data?.campaigns.filter((campaign) => (campaign.holdout_pct ?? 0) > 0) ?? [];
  const [choice, setChoice] = useState("");
  const id = campaigns.some((campaign) => campaign.id === choice) ? choice : campaigns.at(-1)?.id;
  if (!id) return null;
  return (
    <section className="mt-4 border-t border-border pt-3">
      <label className="mb-2 flex flex-wrap items-center gap-2 text-sm">
        Campaign comparison
        <select className={sel} value={id} onChange={(e) => setChoice(e.target.value)}>
          {campaigns.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </label>
      <CampaignResults id={id} compact />
    </section>
  );
}

export function WinBackPanel({ onOpen }: { onOpen: (pid: string) => void }) {
  const base = useBase();
  const q = useQuery({
    queryKey: ["followups-winback", base],
    queryFn: () => get<WinBackListApi>(`${base}/followups?view=winback`),
  });
  if (!q.data) return null;
  return (
    <Panel title="Customer returns">
      <WinBackFigures data={q.data} />
      <ContactCampaignComparison />
      {q.data.contacts.length > 0 && (
        <details className="mt-3">
          <summary className="cursor-pointer text-sm text-primary">View contact list</summary>
          <ul className="divide-y divide-border">
            {q.data.contacts.map((contact) => (
              <li key={contact.id} className="flex flex-wrap items-center gap-2 py-2 text-sm">
                <button
                  type="button"
                  className="font-medium text-primary underline"
                  onClick={() => onOpen(contact.pid)}
                >
                  {contact.display_name || contact.pid}
                </button>
                <span>{returnLabel[contact.return_status]}</span>
                <span>{contactDate(contact.contacted_at_cat)}</span>
                {contact.simulated && <b>Simulated</b>}
              </li>
            ))}
          </ul>
        </details>
      )}
    </Panel>
  );
}

/** Marketing Head and Head Office: how staff are contacting customers, in totals only. */
export function ContactSummary() {
  const base = useBase();
  const q = useQuery({
    queryKey: ["followups-summary", base],
    queryFn: () => get<SummaryApi>(`${base}/followups?view=summary`),
  });
  if (!q.data) return null;
  const d = q.data;
  return (
    <Panel
      title="Customer returns"
      sub="How Relationship and Branch Managers reached customers, and how it went."
    >
      <WinBackFigures data={d} />
      <ContactCampaignComparison />
      <div className="mt-4 grid gap-4 md:grid-cols-2" data-testid="contact-summary">
        {(
          [
            ["By channel", d.by_channel, d.channel_labels],
            ["By outcome", d.by_outcome, d.outcome_labels],
          ] as const
        ).map(([title, rows, labels]) => (
          <div key={title}>
            <div className="eyebrow mb-1.5">{title}</div>
            <table className="w-full text-[13px] tnum">
              <tbody>
                {Object.entries(rows).map(([k, v]) => (
                  <tr key={k} className="border-b border-border/70 last:border-0">
                    <td className="py-1.5 pr-3">{labels[k] ?? k}</td>
                    <td className="py-1.5 text-right">{cell(v)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
      </div>
      <p className="mt-2 text-[12px] text-muted-foreground">{d.note}</p>
    </Panel>
  );
}
