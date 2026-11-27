// Run 4: the contact area on the customer profile. WhatsApp thread (simulator or live through Kapso), the
// 24-hour window rule, templates, quick replies, reply buttons, delivery and read ticks, an optional AI draft,
// and contact notes. Staff always press Send; "Done" records a contact note and sends nothing.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, CheckCheck, Send } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { send } from "@/lib/signal/api-client";
import { useSignal } from "@/lib/signal/store";
import { cn } from "@/lib/utils";
import { AiOnly, OutreachPanel } from "./AiPanels";
import { Panel } from "./bits";

interface Msg {
  id: string;
  dir: "out" | "in";
  kind: string;
  text: string;
  ts: string;
  status: "sent" | "delivered" | "read" | "failed" | "received";
  by: string | null;
  template?: string;
  buttons?: string[];
}
interface ThreadApi {
  mode: "simulator" | "live" | "off";
  to_set: boolean;
  to_hint: string | null;
  live_allowed: boolean;
  window: { open: boolean; ends: string | null };
  messages: Msg[];
  notes: { ts: string; by: string; text: string; source: string }[];
  templates: { name: string; label: string; body: string }[];
  quick_replies: string[];
  buttons: string[];
  rule: string;
}
const field = "w-full rounded-md border border-input bg-card px-3 py-2 text-[14px]";
const when = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });

function Ticks({ s }: { s: Msg["status"] }) {
  if (s === "failed") return <span className="text-destructive">failed</span>;
  if (s === "sent") return <Check aria-label="sent" className="inline size-3.5" />;
  return (
    <CheckCheck
      aria-label={s}
      className={cn("inline size-3.5", s === "read" ? "text-sky-500" : "")}
    />
  );
}

export function ContactPanel({ pid, action }: { pid: string; action: string | null }) {
  const { s } = useSignal();
  const base = `/api/v1/${encodeURIComponent(s.dataset)}/${encodeURIComponent(s.asOf)}/whatsapp/${encodeURIComponent(pid)}`;
  const qc = useQueryClient();
  const key = ["wa", base];
  const q = useQuery({
    queryKey: key,
    queryFn: async () => {
      const r = await fetch(base, { credentials: "same-origin" });
      const j = (await r.json().catch(() => ({}))) as ThreadApi & { error?: string };
      if (!r.ok) throw new Error(j.error ?? `failed (${r.status})`);
      return j;
    },
    refetchInterval: 3000,
  });
  const [text, setText] = useState("");
  const [buttons, setButtons] = useState(false);
  const [tpl, setTpl] = useState("");
  const [to, setTo] = useState("");
  const [reply, setReply] = useState("");
  const [note, setNote] = useState("");
  const done = () => void qc.invalidateQueries({ queryKey: key });
  const err = (e: Error) => toast.error(e.message);
  const sendMsg = useMutation({
    mutationFn: (b: Record<string, unknown>) => send(`${base}/send`, b),
    onSuccess: () => {
      setText("");
      setButtons(false);
      done();
    },
    onError: err,
  });
  const sim = useMutation({
    mutationFn: (t: string) => send(`${base}/simulate`, { text: t }),
    onSuccess: () => {
      setReply("");
      done();
    },
    onError: err,
  });
  const addNote = useMutation({
    mutationFn: (b: { text: string; source: string }) => send(`${base}/note`, b),
    onSuccess: () => {
      setNote("");
      toast.success("Contact note recorded. Nothing was sent.");
      done();
    },
    onError: err,
  });
  const t = q.data;
  const toField = t?.mode === "live" && !t.to_set ? { to } : {};
  return (
    <Panel
      title="Contact"
      sub="SIGNAL never contacts a customer by itself: staff review and press Send."
    >
      {q.isError ? (
        <p className="text-[13px] text-muted-foreground" data-testid="contact-area">
          {(q.error as Error).message}
        </p>
      ) : !t ? (
        <p className="text-[13px] text-muted-foreground">Loading…</p>
      ) : (
        <div className="space-y-4" data-testid="contact-area">
          <div className="flex flex-wrap items-center gap-2 text-[12px]">
            <span
              className={cn(
                "rounded px-1.5 py-0.5 font-medium",
                t.mode === "live" ? "bg-success-soft text-success" : "bg-gold-soft text-gold-ink",
              )}
              data-testid="wa-mode"
            >
              {t.mode === "live"
                ? "WhatsApp live (Kapso)"
                : "WhatsApp simulator: nothing leaves SIGNAL"}
            </span>
            <span className="text-muted-foreground">
              {t.window.open
                ? `Chat window open until ${when(t.window.ends!)}`
                : "Chat window closed: send an approved template; free text opens when the customer replies"}
            </span>
          </div>
          {t.mode === "live" && !t.live_allowed && (
            <p className="rounded bg-warning-soft px-2 py-1 text-[12px] text-warning">
              Live WhatsApp works only on the synthetic demo bank. BancABC-derived records never
              leave SIGNAL.
            </p>
          )}
          <div
            className="max-h-[360px] space-y-2 overflow-y-auto rounded-md bg-muted/40 p-3"
            data-testid="wa-thread"
          >
            {t.messages.length === 0 && (
              <p className="text-[13px] text-muted-foreground">No messages yet.</p>
            )}
            {t.messages.map((m) => (
              <div
                key={m.id}
                className={cn("flex", m.dir === "out" ? "justify-end" : "justify-start")}
              >
                <div
                  className={cn(
                    "max-w-[85%] rounded-lg px-3 py-2 text-[14px] shadow-sm",
                    m.dir === "out" ? "bg-primary/10" : "bg-card",
                  )}
                >
                  {m.template && <div className="eyebrow mb-1">Template · {m.template}</div>}
                  <div className="whitespace-pre-wrap">{m.text}</div>
                  {m.buttons && (
                    <div className="mt-1 flex flex-wrap gap-1">
                      {m.buttons.map((b) => (
                        <span key={b} className="rounded border border-border px-1.5 text-[12px]">
                          {b}
                        </span>
                      ))}
                    </div>
                  )}
                  <div className="mt-1 flex items-center justify-end gap-1 text-[11px] text-muted-foreground">
                    {m.by ? `${m.by} · ` : m.kind === "reply" ? "button · " : ""}
                    {when(m.ts)} {m.dir === "out" && <Ticks s={m.status} />}
                  </div>
                </div>
              </div>
            ))}
          </div>

          {t.mode === "live" && !t.to_set && t.live_allowed && (
            <label className="block text-[12px]">
              WhatsApp number (international format; must be on the test allow-list)
              <input
                aria-label="WhatsApp number"
                className={field}
                inputMode="tel"
                value={to}
                maxLength={20}
                onChange={(e) => setTo(e.target.value)}
              />
            </label>
          )}

          {!t.window.open ? (
            <div className="flex flex-col gap-2 md:flex-row md:items-end">
              <label className="flex-1 text-[12px]">
                Approved template
                <select
                  aria-label="Template"
                  className={field}
                  value={tpl}
                  onChange={(e) => setTpl(e.target.value)}
                >
                  <option value="">Choose a template</option>
                  {t.templates.map((x) => (
                    <option key={x.name} value={x.name}>
                      {x.label}
                    </option>
                  ))}
                </select>
              </label>
              <Button
                size="sm"
                disabled={!tpl || sendMsg.isPending}
                onClick={() => sendMsg.mutate({ template: tpl, ...toField })}
              >
                <Send className="size-4" /> Send template
              </Button>
            </div>
          ) : (
            <div className="space-y-2">
              <div className="flex flex-wrap gap-1.5">
                {t.quick_replies.map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setText(r)}
                    className="rounded-full border border-border px-2.5 py-1 text-left text-[12px] hover:bg-accent"
                  >
                    {r}
                  </button>
                ))}
              </div>
              <textarea
                aria-label="Message"
                className={field}
                rows={3}
                maxLength={1000}
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder="Type a message, pick a quick reply, or use the AI draft"
              />
              <div className="flex flex-wrap items-center gap-3">
                <label className="flex items-center gap-1.5 text-[13px]">
                  <input
                    type="checkbox"
                    checked={buttons}
                    onChange={(e) => setButtons(e.target.checked)}
                  />
                  Add reply buttons ({t.buttons.join(", ")})
                </label>
                <Button
                  size="sm"
                  className="ml-auto"
                  disabled={!text.trim() || sendMsg.isPending}
                  onClick={() =>
                    sendMsg.mutate({ text: text.trim(), with_buttons: buttons, ...toField })
                  }
                >
                  <Send className="size-4" /> Send
                </Button>
              </div>
            </div>
          )}
          {action && ["Help", "Service first", "Sell"].includes(action) && (
            <AiOnly>
              <OutreachPanel
                scope={{ dataset: s.dataset, asOf: s.asOf }}
                pid={pid}
                onText={(x) => x && setText(x)}
              />
            </AiOnly>
          )}

          {t.mode === "simulator" && (
            <div className="rounded-md border border-dashed border-border p-3">
              <div className="eyebrow mb-1">Rehearse: the customer replies</div>
              <div className="flex flex-wrap gap-1.5">
                {t.buttons.map((b) => (
                  <Button key={b} size="sm" variant="outline" onClick={() => sim.mutate(b)}>
                    {b}
                  </Button>
                ))}
              </div>
              <div className="mt-2 flex gap-2">
                <input
                  aria-label="Simulated customer reply"
                  className={field}
                  value={reply}
                  maxLength={1000}
                  placeholder="Type what the customer says"
                  onChange={(e) => setReply(e.target.value)}
                />
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!reply.trim()}
                  onClick={() => sim.mutate(reply.trim())}
                >
                  Reply
                </Button>
              </div>
            </div>
          )}

          <div>
            <div className="eyebrow mb-1">Contact notes</div>
            <textarea
              aria-label="Contact note"
              className={field}
              rows={2}
              maxLength={500}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="What was agreed, e.g. Customer will visit Samora Machel branch on Friday"
            />
            <div className="mt-2 flex flex-wrap gap-2">
              <Button
                size="sm"
                disabled={!note.trim() || addNote.isPending}
                onClick={() => addNote.mutate({ text: note.trim(), source: "whatsapp" })}
              >
                Done: record contact note
              </Button>
              <span className="self-center text-[12px] text-muted-foreground">
                Records a note only; nothing is sent.
              </span>
            </div>
            <ul className="mt-2 space-y-1 text-[13px]" data-testid="contact-notes">
              {t.notes.map((n, i) => (
                <li key={i} className="border-b border-border/60 py-1">
                  <span className="text-muted-foreground">
                    {when(n.ts)} · {n.by}
                    {n.source === "whatsapp" ? " · WhatsApp" : ""}:
                  </span>{" "}
                  {n.text}
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </Panel>
  );
}
