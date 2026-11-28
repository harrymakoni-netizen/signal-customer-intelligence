// IT Administrator: the WhatsApp staff bot. Issue access codes (one per person, one role, used once), see which are
// used, expired or cancelled, check the connection, and try the bot in a chat box that behaves like WhatsApp.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, RotateCcw, Send } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { send, useUsers } from "@/lib/signal/api-client";
import { ROLE_LABEL } from "@/lib/signal/labels";
import { cn } from "@/lib/utils";
import { PageHead, Panel } from "./bits";

interface CodeRow {
  id: string;
  username: string;
  display_name: string;
  role: keyof typeof ROLE_LABEL;
  created_by: string;
  created_at: string;
  expires_at: string;
  status: "active" | "used" | "cancelled" | "expired";
  used_at: string | null;
  phone_tail: string | null;
}
interface Status {
  mode: "off" | "simulator" | "live";
  bot_enabled: boolean;
  live_configured: boolean;
  webhook_path: string;
  webhook_secret_set: boolean;
  allowlist_count: number;
}
interface HookCall {
  at: string;
  http: number;
  event: string | null;
  fields: string | null;
  from_tail: string | null;
  outcome: string;
}
const BOT_ROLES = ["rm", "viewer", "supervisor"];
const when = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
const STATUS_STYLE: Record<CodeRow["status"], string> = {
  active: "bg-success-soft text-success",
  used: "bg-primary/10 text-primary",
  expired: "bg-muted text-muted-foreground",
  cancelled: "bg-destructive/10 text-destructive",
};

/** A plain checklist of what is still needed before WhatsApp messages reach SIGNAL. */
function GoLive({ s }: { s: Status }) {
  const checks: [boolean, string][] = [
    [s.mode === "live", 'WHATSAPP_MODE is set to "live" in Render'],
    [s.live_configured, "KAPSO_API_KEY and KAPSO_PHONE_NUMBER_ID are set in Render"],
    [
      s.webhook_secret_set,
      "KAPSO_WEBHOOK_SECRET is set in Render (the secret Kapso shows for the webhook)",
    ],
    [s.bot_enabled, 'The bot is on (WHATSAPP_BOT is not "off")'],
  ];
  const ready = checks.every(([ok]) => ok);
  return (
    <div
      className={cn(
        "mb-4 rounded-lg border px-4 py-3",
        ready ? "border-success/40 bg-success-soft" : "border-gold/60 bg-gold-soft",
      )}
      data-testid="go-live"
    >
      <div className="mb-1 text-[14px] font-semibold">
        {ready
          ? "Ready: messages to the WhatsApp number reach the bot"
          : "Not live yet: the bot cannot answer on WhatsApp"}
      </div>
      <ul className="space-y-0.5 text-[13px]">
        {checks.map(([ok, text]) => (
          <li key={text} className={ok ? "text-success" : "text-foreground"}>
            {ok ? "✓" : "✗"} {text}
          </li>
        ))}
      </ul>
      {!ready && (
        <p className="mt-1 text-[12px] text-muted-foreground">
          The practice chat below works regardless. After changing Render settings, wait for the
          redeploy to finish.
        </p>
      )}
    </div>
  );
}

async function getJson<T>(url: string): Promise<T> {
  const r = await fetch(url, { credentials: "same-origin" });
  const j = (await r.json().catch(() => ({}))) as T & { error?: string };
  if (!r.ok) throw new Error(j.error ?? `failed (${r.status})`);
  return j;
}

export function WhatsAppBotView() {
  const qc = useQueryClient();
  const users = useUsers().data?.users ?? [];
  const status = useQuery({
    queryKey: ["wa-status"],
    queryFn: () => getJson<Status>("/api/v1/whatsapp/status"),
  });
  const codes = useQuery({
    queryKey: ["wa-codes"],
    queryFn: () => getJson<{ codes: CodeRow[] }>("/api/v1/admin/wa-codes"),
    refetchInterval: 5000,
  });
  const calls = useQuery({
    queryKey: ["wa-calls"],
    queryFn: () => getJson<{ calls: HookCall[] }>("/api/v1/whatsapp/log"),
    refetchInterval: 5000,
  });
  const [fresh, setFresh] = useState<{
    code: string;
    user: string;
    role: string;
    expires_at: string;
  } | null>(null);
  const make = useMutation({
    mutationFn: (id: string) =>
      send<{ code: string; user: string; role: string; expires_at: string }>(
        `/api/v1/admin/users/${encodeURIComponent(id)}/wa-code`,
      ),
    onSuccess: (r) => {
      setFresh(r);
      void qc.invalidateQueries({ queryKey: ["wa-codes"] });
    },
    onError: (e) => toast.error(e.message),
  });
  const cancel = useMutation({
    mutationFn: (id: string) => send(`/api/v1/admin/wa-codes/${encodeURIComponent(id)}/cancel`),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["wa-codes"] }),
    onError: (e) => toast.error(e.message),
  });
  const staff = users.filter((u) => u.active && BOT_ROLES.includes(u.role));
  const s = status.data;
  return (
    <div className="min-w-0 space-y-5">
      <PageHead
        num="WhatsApp bot"
        title="WhatsApp bot for staff"
        sub="Relationship Managers, Marketing Heads and Branch Managers message the SIGNAL number, choose their role and enter an access code from you. They get totals and trends, never customer names."
      />
      <Panel title="Connection">
        {s && <GoLive s={s} />}
        {!s ? (
          <p className="text-[13px] text-muted-foreground">Loading…</p>
        ) : (
          <dl className="grid gap-x-6 gap-y-2 text-[14px] md:grid-cols-2" data-testid="wa-status">
            <div>
              <dt className="eyebrow">Mode</dt>
              <dd>
                {s.mode === "live"
                  ? "Live: connected to WhatsApp through Kapso"
                  : s.mode === "simulator"
                    ? "Practice only: nothing is sent to WhatsApp"
                    : "Off"}
              </dd>
            </div>
            <div>
              <dt className="eyebrow">Bot</dt>
              <dd>{s.bot_enabled ? "On" : "Off (WHATSAPP_BOT=off)"}</dd>
            </div>
            <div>
              <dt className="eyebrow">Webhook address for Kapso</dt>
              <dd className="break-all font-mono text-[12px]">
                {typeof window !== "undefined" ? window.location.origin : ""}
                {s.webhook_path}
              </dd>
            </div>
            <div>
              <dt className="eyebrow">Kapso keys</dt>
              <dd>
                {s.live_configured ? "API key and number set" : "Not set"} ·{" "}
                {s.webhook_secret_set ? "webhook secret set" : "webhook secret missing"}
              </dd>
            </div>
          </dl>
        )}
      </Panel>

      <Panel
        title="Access codes"
        sub="Create a code for one person. It works once, on one phone, and expires after 7 days. A new code replaces the old one. Cancelling a code signs that person out of WhatsApp at once."
      >
        {fresh && (
          <div
            className="mb-4 flex flex-wrap items-center gap-3 rounded-lg border border-gold/60 bg-gold-soft px-4 py-3"
            data-testid="new-code"
          >
            <div>
              <div className="text-[12px] text-gold-ink">
                Code for {fresh.user} ({ROLE_LABEL[fresh.role as keyof typeof ROLE_LABEL]}). Shown
                once: copy it now.
              </div>
              <div className="font-mono text-[26px] font-semibold tracking-widest text-foreground">
                {fresh.code}
              </div>
              <div className="text-[12px] text-gold-ink">Expires {when(fresh.expires_at)}</div>
            </div>
            <Button
              size="sm"
              variant="outline"
              className="ml-auto"
              onClick={() =>
                navigator.clipboard?.writeText(fresh.code).then(() => toast.success("Code copied"))
              }
            >
              <Copy className="size-4" /> Copy
            </Button>
          </div>
        )}
        <div className="space-y-1">
          {staff.length === 0 && (
            <p className="text-[13px] text-muted-foreground">
              No Relationship Managers, Marketing Heads or Branch Managers yet. Create them in Users
              first.
            </p>
          )}
          {staff.map((u) => (
            <div
              key={u.id}
              className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border/60 py-2 text-[14px]"
            >
              <span className="font-medium">{u.display_name}</span>
              <span className="text-muted-foreground">
                {u.username} · {ROLE_LABEL[u.role]}
              </span>
              <Button
                size="sm"
                variant="outline"
                className="ml-auto"
                disabled={make.isPending}
                onClick={() => make.mutate(u.id)}
              >
                Create code
              </Button>
            </div>
          ))}
        </div>
        <div className="mt-5 overflow-x-auto">
          <table className="w-full min-w-[640px] text-[13px]" data-testid="code-table">
            <thead>
              <tr className="border-b border-border text-left">
                <th className="eyebrow py-2 pr-3">Person</th>
                <th className="eyebrow py-2 pr-3">Role</th>
                <th className="eyebrow py-2 pr-3">Status</th>
                <th className="eyebrow py-2 pr-3">Created</th>
                <th className="eyebrow py-2 pr-3">Phone</th>
                <th className="eyebrow py-2" />
              </tr>
            </thead>
            <tbody>
              {(codes.data?.codes ?? []).map((c) => (
                <tr key={c.id} className="border-b border-border/70">
                  <td className="py-1.5 pr-3 font-medium">{c.display_name}</td>
                  <td className="py-1.5 pr-3">{ROLE_LABEL[c.role]}</td>
                  <td className="py-1.5 pr-3">
                    <span
                      className={cn(
                        "rounded px-1.5 py-0.5 text-[12px] font-medium",
                        STATUS_STYLE[c.status],
                      )}
                    >
                      {c.status === "used"
                        ? "In use"
                        : c.status[0]!.toUpperCase() + c.status.slice(1)}
                    </span>
                  </td>
                  <td className="py-1.5 pr-3 text-muted-foreground">{when(c.created_at)}</td>
                  <td className="py-1.5 pr-3 text-muted-foreground">
                    {c.phone_tail ? `ends ${c.phone_tail}` : "—"}
                  </td>
                  <td className="py-1.5 text-right">
                    {(c.status === "active" || c.status === "used") && (
                      <Button size="sm" variant="outline" onClick={() => cancel.mutate(c.id)}>
                        Cancel
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
              {codes.data && codes.data.codes.length === 0 && (
                <tr>
                  <td colSpan={6} className="py-3 text-muted-foreground">
                    No codes yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Panel>

      <Panel
        title="Recent calls from WhatsApp"
        sub="What arrived from Kapso and what SIGNAL did with it. If a message to the number gets no answer, look here first. Message text and phone numbers are never shown."
      >
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-[13px]" data-testid="hook-log">
            <thead>
              <tr className="border-b border-border text-left">
                <th className="eyebrow py-2 pr-3">When</th>
                <th className="eyebrow py-2 pr-3">Result</th>
                <th className="eyebrow py-2 pr-3">What SIGNAL did</th>
                <th className="eyebrow py-2">Phone</th>
              </tr>
            </thead>
            <tbody>
              {(calls.data?.calls ?? []).map((c, i) => (
                <tr key={i} className="border-b border-border/70 align-top">
                  <td className="py-1.5 pr-3 whitespace-nowrap text-muted-foreground">
                    {when(c.at)}
                  </td>
                  <td className="py-1.5 pr-3">
                    <span
                      className={cn(
                        "rounded px-1.5 py-0.5 text-[12px] font-medium",
                        c.http < 300
                          ? "bg-success-soft text-success"
                          : "bg-destructive/10 text-destructive",
                      )}
                    >
                      {c.http < 300 ? "Received" : "Not accepted"}
                    </span>
                  </td>
                  <td className="py-1.5 pr-3">
                    {c.outcome}
                    {c.fields && (
                      <div className="mt-0.5 font-mono text-[11px] text-muted-foreground">
                        {c.event ? `${c.event} · ` : ""}fields: {c.fields}
                      </div>
                    )}
                  </td>
                  <td className="py-1.5 text-muted-foreground">
                    {c.from_tail ? `ends ${c.from_tail}` : "—"}
                  </td>
                </tr>
              ))}
              {calls.data && calls.data.calls.length === 0 && (
                <tr>
                  <td colSpan={4} className="py-3 text-muted-foreground">
                    Nothing has arrived from WhatsApp yet. Send "hello" to the number from your
                    phone: if nothing appears here, Kapso is not reaching SIGNAL, so check the
                    webhook address and that it is switched on in Kapso.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Panel>

      <PracticeChat />
    </div>
  );
}

/** Looks and behaves like the WhatsApp conversation, with no phone and no Kapso. */
function PracticeChat() {
  const [log, setLog] = useState<{ me: boolean; text: string }[]>([]);
  const [text, setText] = useState("");
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [log]);
  const post = useMutation({
    mutationFn: (b: { text?: string; reset?: boolean }) =>
      send<{ replies: string[] }>("/api/v1/whatsapp/bot/practice", b),
  });
  const go = (t: string) => {
    const v = t.trim();
    if (!v || post.isPending) return;
    setText("");
    setLog((l) => [...l, { me: true, text: v }]);
    post.mutate(
      { text: v },
      {
        onSuccess: (r) => setLog((l) => [...l, ...r.replies.map((x) => ({ me: false, text: x }))]),
        onError: (e) => setLog((l) => [...l, { me: false, text: e.message }]),
      },
    );
  };
  return (
    <Panel
      title="Try the bot"
      sub="The same conversation staff have on WhatsApp. Say hello, choose a role, then enter a code you created above."
      right={
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            setLog([]);
            post.mutate({ reset: true });
          }}
        >
          <RotateCcw className="size-4" /> Start over
        </Button>
      }
    >
      <div
        className="mx-auto max-w-md overflow-hidden rounded-2xl border border-border bg-[#e9efe6] dark:bg-muted"
        data-testid="practice-chat"
      >
        <div className="bg-[#0b5d52] px-4 py-2.5 text-[14px] font-semibold text-white">
          SIGNAL · BancABC
        </div>
        <div className="h-[340px] space-y-2 overflow-y-auto px-3 py-3">
          {log.length === 0 && (
            <p className="text-center text-[12px] text-muted-foreground">Type "hello" to start.</p>
          )}
          {log.map((m, i) => (
            <div key={i} className={cn("flex", m.me ? "justify-end" : "justify-start")}>
              <div
                className={cn(
                  "max-w-[85%] whitespace-pre-wrap rounded-lg px-3 py-2 text-[14px] shadow-sm",
                  m.me ? "bg-[#d9fdd3] text-foreground" : "bg-white text-foreground",
                )}
              >
                {m.text}
              </div>
            </div>
          ))}
          <div ref={end} />
        </div>
        <form
          className="flex gap-2 bg-[#f0f2f5] p-2"
          onSubmit={(e) => {
            e.preventDefault();
            go(text);
          }}
        >
          <input
            aria-label="Message"
            className="h-10 min-w-0 flex-1 rounded-full border border-input bg-white px-4 text-[14px] text-foreground"
            placeholder="Type a message"
            value={text}
            maxLength={400}
            onChange={(e) => setText(e.target.value)}
          />
          <button
            type="submit"
            aria-label="Send"
            className="inline-flex size-10 items-center justify-center rounded-full bg-[#0b5d52] text-white"
          >
            <Send className="size-4" />
          </button>
        </form>
      </div>
    </Panel>
  );
}
