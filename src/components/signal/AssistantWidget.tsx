// Ask SIGNAL: a floating assistant on every screen for Relationship Managers, Branch Managers, the Marketing Head
// and Head Office. Answers always come from SIGNAL's own reports (Gemini only reads the question when AI is on;
// otherwise keywords route it), and each answer shows the figures it came from.
import { useMutation } from "@tanstack/react-query";
import { MessageCircle, Send, Sparkles, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { send, useMe, type Role } from "@/lib/signal/api-client";
import { useSignal } from "@/lib/signal/store";
import { cn } from "@/lib/utils";
import { ReportTable } from "./ReportsView";

interface Answer {
  question: string;
  refused: boolean;
  answer: string;
  customer_note?: string | null;
  figures_from?: string;
  source?: "ai" | "template";
  report?: Parameters<typeof ReportTable>[0]["r"];
}
type Turn = { q: string; a?: Answer; error?: string };

const EXAMPLES: Partial<Record<Role, string[]>> = {
  rm: [
    "How many of my customers should I contact this week?",
    "How much fee revenue is at risk in my portfolio?",
    "How is churn into dormancy moving?",
  ],
  supervisor: [
    "How many customers should my branch contact this week?",
    "How much fee revenue is at risk in my branch?",
    "How is churn into dormancy moving for SME customers?",
  ],
  viewer: [
    "How is churn into dormancy moving for SME customers?",
    "How much fee revenue is at risk in Harare Main?",
    "Which branch has the most revenue at risk?",
  ],
  executive: [
    "How much fee revenue did we lose to dormancy this year?",
    "How is churn into dormancy moving in ZiG accounts?",
    "How much fee revenue is at risk across the bank?",
  ],
};
const SHOWN_FOR: Role[] = ["rm", "supervisor", "viewer", "executive"];

export function AssistantWidget() {
  const role = useMe().data?.user.role;
  const { s } = useSignal();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [turns, setTurns] = useState<Turn[]>([]);
  const end = useRef<HTMLDivElement>(null);
  const base = `/api/v1/${encodeURIComponent(s.dataset)}/${encodeURIComponent(s.asOf)}`;
  const ask = useMutation({
    mutationFn: (question: string) => send<Answer>(`${base}/ai/ask-reports`, { question }),
  });
  useEffect(() => {
    setTurns([]);
  }, [s.dataset, role]);
  useEffect(() => {
    // braces matter: newer browsers return a Promise from scrollIntoView, which React would call as a cleanup
    end.current?.scrollIntoView({ block: "end" });
  }, [turns, open]);
  if (!role || !SHOWN_FOR.includes(role)) return null;

  const submit = (question: string) => {
    const text = question.trim();
    if (text.length < 1 || ask.isPending) return;
    setQ("");
    setTurns((t) => [...t, { q: text }]);
    ask.mutate(text, {
      onSuccess: (a) => setTurns((t) => t.map((x, i) => (i === t.length - 1 ? { ...x, a } : x))),
      onError: (e) =>
        setTurns((t) => t.map((x, i) => (i === t.length - 1 ? { ...x, error: e.message } : x))),
    });
  };

  return (
    <>
      {!open && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          data-testid="assistant-open"
          className="fixed right-4 bottom-4 z-40 inline-flex items-center gap-2 rounded-full bg-primary px-4 py-3 text-[14px] font-semibold text-primary-foreground shadow-lg hover:opacity-95 md:right-6 md:bottom-6 print:hidden"
        >
          <MessageCircle className="size-5" /> Ask SIGNAL
        </button>
      )}
      {open && (
        <div
          role="dialog"
          aria-label="Ask SIGNAL"
          data-testid="assistant"
          className="fixed inset-x-0 bottom-0 z-40 flex max-h-[85vh] flex-col rounded-t-2xl border border-border bg-card shadow-2xl md:inset-x-auto md:right-6 md:bottom-6 md:h-[620px] md:max-h-[80vh] md:w-[420px] md:rounded-2xl print:hidden"
        >
          <div className="flex items-center justify-between rounded-t-2xl bg-navy px-4 py-3 text-navy-foreground">
            <div>
              <div className="flex items-center gap-1.5 text-[15px] font-semibold">
                <Sparkles className="size-4 text-gold" /> Ask SIGNAL
              </div>
              <div className="text-[11px] text-navy-muted">
                Answers come from SIGNAL&apos;s reports for your role.
              </div>
            </div>
            <button
              type="button"
              aria-label="Close"
              className="rounded p-1 hover:bg-white/10"
              onClick={() => setOpen(false)}
            >
              <X className="size-5" />
            </button>
          </div>
          <div className="flex-1 space-y-3 overflow-y-auto px-4 py-3">
            {turns.length === 0 && (
              <div className="space-y-2">
                <p className="text-[14px] text-muted-foreground">
                  Ask in your own words, for example:
                </p>
                {(EXAMPLES[role] ?? []).map((x) => (
                  <button
                    key={x}
                    type="button"
                    onClick={() => submit(x)}
                    className="block w-full rounded-lg border border-border px-3 py-2 text-left text-[13px] hover:bg-accent"
                  >
                    {x}
                  </button>
                ))}
              </div>
            )}
            {turns.map((t, i) => (
              <div key={i} className="space-y-2">
                <div className="ml-auto w-fit max-w-[85%] rounded-2xl rounded-br-sm bg-primary px-3 py-2 text-[14px] text-primary-foreground">
                  {t.q}
                </div>
                {t.error ? (
                  <div className="max-w-[90%] rounded-2xl rounded-bl-sm bg-destructive/10 px-3 py-2 text-[14px] text-destructive">
                    {t.error}
                  </div>
                ) : !t.a ? (
                  <div className="w-fit rounded-2xl rounded-bl-sm bg-muted px-3 py-2 text-[14px] text-muted-foreground">
                    Looking it up…
                  </div>
                ) : (
                  <div className="max-w-[95%] space-y-2 rounded-2xl rounded-bl-sm bg-muted px-3 py-2">
                    <p className="text-[14px] leading-relaxed whitespace-pre-line">{t.a.answer}</p>
                    {t.a.customer_note && (
                      <p className="text-[12px] text-muted-foreground">{t.a.customer_note}</p>
                    )}
                    {t.a.report && (
                      <details className="text-[12px]">
                        <summary className="cursor-pointer text-primary">Show the figures</summary>
                        <div className="mt-2 max-h-60 overflow-auto rounded border border-border bg-card p-2">
                          <ReportTable r={t.a.report} />
                        </div>
                      </details>
                    )}
                    {!t.a.refused && t.a.report && (
                      <p className="text-[11px] text-muted-foreground">
                        {t.a.source === "ai"
                          ? "Question read by Gemini; figures from SIGNAL's reports."
                          : "Figures from SIGNAL's reports."}
                      </p>
                    )}
                  </div>
                )}
              </div>
            ))}
            <div ref={end} />
          </div>
          <form
            className="flex gap-2 border-t border-border p-3"
            onSubmit={(e) => {
              e.preventDefault();
              submit(q);
            }}
          >
            <input
              aria-label="Your question"
              className="h-10 min-w-0 flex-1 rounded-full border border-input bg-card px-4 text-[14px]"
              placeholder="Type a question"
              value={q}
              maxLength={300}
              onChange={(e) => setQ(e.target.value)}
            />
            <button
              type="submit"
              aria-label="Send"
              disabled={q.trim().length < 1 || ask.isPending}
              className={cn(
                "inline-flex size-10 items-center justify-center rounded-full bg-primary text-primary-foreground",
                (q.trim().length < 1 || ask.isPending) && "opacity-50",
              )}
            >
              <Send className="size-4" />
            </button>
          </form>
        </div>
      )}
    </>
  );
}
