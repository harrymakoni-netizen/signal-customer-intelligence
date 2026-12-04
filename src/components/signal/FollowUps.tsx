// Contact log. SIGNAL contacts nobody: staff call, message or email the customer with their own tools, then record
// here what happened and when to follow up. "Follow-ups due" lists the person's open follow-ups on their home screen.
// Marketing and Head Office see only rounded totals by channel and outcome.
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { send } from "@/lib/signal/api-client";
import { useSignal } from "@/lib/signal/store";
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
const isoIn = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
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
}
interface CustomerApi {
  follow_ups: Item[];
  channels: { value: string; label: string }[];
  outcomes: { value: string; label: string }[];
  note: string;
}

/** On the customer profile: what has been tried, and a short form to record the next contact. */
export function ContactLog({ pid, campaign }: { pid: string; campaign?: string }) {
  const base = useBase();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["followups", base, pid],
    queryFn: () => get<CustomerApi>(`${base}/followups/customer/${encodeURIComponent(pid)}`),
  });
  const [channel, setChannel] = useState("call");
  const [outcome, setOutcome] = useState("reached");
  const [note, setNote] = useState("");
  const [next, setNext] = useState("");
  const [busy, setBusy] = useState(false);
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ["followups"] });
    void qc.invalidateQueries({ queryKey: ["followups-due"] });
  };
  const save = async () => {
    setBusy(true);
    try {
      await send(`${base}/followups`, {
        pid,
        channel,
        outcome,
        note: note.trim(),
        ...(next ? { next_follow_up: next } : {}),
        ...(campaign ? { campaign } : {}),
      });
      toast.success(next ? `Saved. Follow-up on ${nice(next)}.` : "Contact saved.");
      setNote("");
      setNext("");
      refresh();
    } catch (e) {
      toast.error((e as Error).message);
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
    <Panel
      title="Contact log"
      sub="After you call, message or email this customer, record what happened and when to follow up."
    >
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
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <label className="flex flex-col gap-1 text-[12px]">
            How you contacted them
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
          <label className="flex flex-col gap-1 text-[12px]">
            What happened
            <select
              aria-label="Contact outcome"
              className={sel}
              value={outcome}
              onChange={(e) => setOutcome(e.target.value)}
            >
              {(q.data?.outcomes ?? []).map((c) => (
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
          <Button size="sm" disabled={busy || !q.data} onClick={() => void save()}>
            Save contact
          </Button>
          <span className="text-[12px] text-muted-foreground">{q.data?.note}</span>
        </div>
        <ul className="mt-4 divide-y divide-border text-[13px]" data-testid="contact-history">
          {history.map((x) => (
            <li key={x.id} className="py-2">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
                <b>{x.channel_label}</b>
                <span>{x.outcome_label}</span>
                {x.campaign && (
                  <span className="rounded bg-gold-soft px-1.5 py-0.5 text-[11px] text-gold-ink">
                    {x.campaign}
                  </span>
                )}
                <span className="ml-auto text-muted-foreground">
                  {nice(x.created_at.slice(0, 10))} · {x.by}
                </span>
              </div>
              {x.note && <p className="mt-0.5 text-muted-foreground">{x.note}</p>}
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
              </span>
            </button>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

interface SummaryApi {
  total: { value: number | null; suppressed: boolean };
  by_channel: Record<string, { value: number | null; suppressed: boolean }>;
  by_outcome: Record<string, { value: number | null; suppressed: boolean }>;
  channel_labels: Record<string, string>;
  outcome_labels: Record<string, string>;
  note: string;
}
const cell = (c?: { value: number | null; suppressed: boolean }) =>
  !c ? "—" : c.suppressed ? "<10" : (c.value ?? 0).toLocaleString("en-US");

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
      title={`Staff contact · ${cell(d.total)} contacts recorded`}
      sub="How Relationship and Branch Managers reached customers, and how it went."
    >
      <div className="grid gap-4 md:grid-cols-2" data-testid="contact-summary">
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
