import { Button } from "@/components/ui/button";
import { useEffect, useState } from "react";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { ArrowRight, Check, X, Minus } from "lucide-react";
import { toast } from "sonner";
import { useSignal } from "@/lib/signal/store";
import {
  DEFAULT_AS_OF,
  DEFAULT_DATASET,
  dayOf,
  meta,
  rhythmOf,
  toTxns,
  fmt,
  fmtDay,
  fmtIso,
  type ActionKind,
  type Period,
} from "@/lib/signal/data";
import {
  useDecisions,
  useMe,
  useRecordDecision,
  useReviewDecision,
  useAudit,
  useCustomer,
  useStoreMode,
  useSummary,
  type DecisionApi,
} from "@/lib/signal/api-client";
import { ActionTag, CcyChip, EvidenceTag, SourceNote, Tip } from "./bits";
import { EarlyWarningBadge, ExperimentalTag } from "./ActionsView";
import { Timeline } from "./RhythmView";
import { cn } from "@/lib/utils";
import { AiOnly, CaseNoteCard, OutreachPanel } from "./AiPanels";

const Sec = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <section className="border-t border-border pt-4">
    <h3 className="eyebrow mb-3">{title}</h3>
    {children}
  </section>
);

const GATE_LABEL: Record<string, string> = {
  evidence: "Evidence",
  help_risk_band: "Help: recency priority",
  help_gap_excess: "Help: gap excess",
  sell_risk_band: "Sell: recency priority",
  sell_tier: "Sell: value tier",
  sell_products: "Sell: products held",
  kyc_ok: "KYC",
  status_ok: "Account status",
  product_available: "Product available",
  open_service_issue: "No unresolved complaint or service issue",
  account_restriction: "Account restriction",
  investigate_recent_activity: "Investigate: recent customer activity",
};

/**
 * Which gates explain each action (display grouping only: the action itself always comes from the engine).
 * A failed account-restriction gate is always shown first because it is a caution before any contact.
 */
const ACTION_GATES: Record<string, string[]> = {
  Help: ["evidence", "help_risk_band", "help_gap_excess"],
  "Service first": [
    "evidence",
    "sell_risk_band",
    "sell_tier",
    "sell_products",
    "kyc_ok",
    "status_ok",
    "open_service_issue",
  ],
  Sell: [
    "evidence",
    "sell_risk_band",
    "sell_tier",
    "sell_products",
    "kyc_ok",
    "status_ok",
    "product_available",
    "open_service_issue",
  ],
  Investigate: ["account_restriction", "investigate_recent_activity"],
};

/** Gate -> glossary term, for an explanation tooltip. */
const GATE_TERM: Record<string, string> = {
  evidence: "Evidence",
  help_risk_band: "Recency priority",
  sell_risk_band: "Recency priority",
  help_gap_excess: "Gap excess",
  sell_tier: "Value tier",
};

function GateRow({ g }: { g: { name: string; passed: boolean | null; detail: string } }) {
  return (
    <li className="flex items-start gap-2 px-3 py-2">
      <GateIcon passed={g.passed} />
      <span className="w-40 shrink-0 font-medium">
        {GATE_LABEL[g.name] ?? g.name}
        {GATE_TERM[g.name] && (
          <span className="ml-1 inline-flex align-middle">
            <Tip text={(meta.glossary as Record<string, string>)[GATE_TERM[g.name]!]!} />
          </span>
        )}
      </span>
      <span className="text-muted-foreground">{g.detail}</span>
    </li>
  );
}

function GateIcon({ passed }: { passed: boolean | null }) {
  if (passed === null)
    return <Minus className="size-4 text-muted-foreground" aria-label="not assessable" />;
  return passed ? (
    <Check className="size-4 text-success" aria-label="passed" />
  ) : (
    <X className="size-4 text-destructive" aria-label="failed" />
  );
}

const DECISION_OPTIONS: { value: DecisionApi["decision"]; label: string }[] = [
  { value: "approve", label: "Approve" },
  { value: "reject", label: "Reject" },
  { value: "defer", label: "Defer" },
];
const STATUS_LABEL: Record<DecisionApi["status"], string> = {
  final: "Final",
  pending_approval: "Pending supervisor approval",
  approved: "Approved by supervisor",
  rejected: "Rejected by supervisor",
};

/** A supervisor reviews someone else's Sell proposal (four-eyes). */
function ReviewProposal({ d, myId }: { d: DecisionApi; myId: string }) {
  const [reason, setReason] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const review = useReviewDecision();
  if (d.user_id === myId)
    return (
      <p className="mt-1 text-[12px] text-muted-foreground">
        Your own proposal: another supervisor must approve or reject it (four-eyes rule).
      </p>
    );
  const go = (decision: "approve" | "reject") => {
    if (!reason.trim()) return setErr("A reason is required.");
    review.mutate(
      { id: d.id, decision, reason: reason.trim() },
      {
        onSuccess: () =>
          toast.success(
            `Proposal ${decision === "approve" ? "approved" : "rejected"}. No customer contacted.`,
          ),
        onError: (e) => setErr(e.message),
      },
    );
  };
  return (
    <div className="mt-2 space-y-2">
      <input
        value={reason}
        maxLength={500}
        onChange={(e) => {
          setReason(e.target.value);
          setErr(null);
        }}
        aria-label={`Review reason for proposal ${d.id}`}
        placeholder="Review reason (required)"
        className="h-8 w-full rounded-md border border-input bg-card px-2.5 text-[13px]"
      />
      <div className="flex gap-2">
        <Button size="sm" disabled={review.isPending} onClick={() => go("approve")}>
          Approve Sell
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={review.isPending}
          onClick={() => go("reject")}
        >
          Reject
        </Button>
      </div>
      {err && (
        <p role="alert" className="text-[12px] text-destructive">
          {err}
        </p>
      )}
    </div>
  );
}

export function DecisionPanel({ pid, action }: { pid: string; action: string }) {
  const { s } = useSignal();
  const scope = { dataset: s.dataset, asOf: s.asOf };
  const me = useMe().data;
  const role = me?.user.role;
  const isSell = action === "Sell";
  const canRecord = role === "rm" || role === "supervisor";
  const [decision, setDecision] = useState<DecisionApi["decision"]>(isSell ? "propose" : "approve");
  const [reason, setReason] = useState("");
  const [outreach, setOutreach] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const record = useRecordDecision(scope);
  const canDraft = canRecord && ["Help", "Service first", "Sell"].includes(action);
  const history = useDecisions(scope, { pid, limit: 50 });
  useEffect(() => {
    setDecision(isSell ? "propose" : "approve");
    setReason("");
    setErr(null);
  }, [pid, isSell]);
  const needsReason = decision === "reject" || decision === "defer";
  const submit = () => {
    if (needsReason && !reason.trim()) return setErr("A reason is required to reject or defer.");
    record.mutate(
      {
        pid,
        action_shown: action,
        decision,
        reason: reason.trim(),
        ...(outreach.trim() ? { outreach_text: outreach.trim() } : {}),
      },
      {
        onSuccess: (r) => {
          const what =
            r.decision.status === "pending_approval"
              ? "Sell proposal sent for supervisor approval"
              : "Decision recorded";
          toast.success(
            `${what}${r.store === "memory" ? " (demo mode: not saved)" : ""}. No customer contacted.`,
          );
          setReason("");
          setErr(null);
        },
        onError: (e) => setErr(e.message),
      },
    );
  };
  const options = isSell
    ? [{ value: "propose" as const, label: "Propose Sell" }]
    : DECISION_OPTIONS;
  return (
    <Sec title="Record a decision">
      {me?.store === "memory" && (
        <p
          role="status"
          className="mb-3 rounded-md bg-warning-soft px-3 py-2 text-[13px] font-medium text-warning"
        >
          Demo mode: decisions are not saved.
        </p>
      )}
      {!canRecord ? (
        <p className="rounded-md bg-muted px-3 py-2 text-[13px] text-muted-foreground">
          Your role ({role ?? "unknown"}) can read this customer but not record decisions. Decisions
          need a relationship manager or supervisor.
        </p>
      ) : (
        <>
          <p className="mb-2 text-[13px] text-muted-foreground">
            Recording as <b className="text-foreground">{me?.user.display_name}</b> ({role}).
          </p>
          <div role="radiogroup" aria-label="Decision" className="flex flex-wrap gap-2">
            {options.map(({ value, label }) => (
              <Button
                variant="unstyled"
                size="unstyled"
                key={value}
                role="radio"
                aria-checked={decision === value}
                onClick={() => setDecision(value)}
                className={cn(
                  "rounded-md border px-3 py-1.5 text-[13px] font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary",
                  decision === value
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-border hover:bg-accent",
                )}
              >
                {label}
              </Button>
            ))}
            {isSell && (
              <Button
                variant="unstyled"
                size="unstyled"
                disabled
                title="Supervisor approval required"
                className="cursor-not-allowed rounded-md border border-border px-3 py-1.5 text-[13px] font-medium text-muted-foreground opacity-60"
              >
                Approve
              </Button>
            )}
          </div>
          {isSell && (
            <p className="mt-2 text-[12px] text-muted-foreground">
              Supervisor approval required: a Sell is proposed here and approved or rejected by a
              different supervisor.
            </p>
          )}
          <label className="mt-3 block">
            <span className="eyebrow">Reason {needsReason ? "(required)" : "(optional)"}</span>
            <textarea
              value={reason}
              maxLength={500}
              onChange={(e) => {
                setReason(e.target.value);
                setErr(null);
              }}
              rows={3}
              aria-invalid={!!err}
              className={cn(
                "mt-1 w-full rounded-md border bg-card px-3 py-2 text-[14px]",
                err ? "border-destructive" : "border-input",
              )}
              placeholder={meta.labels.EvidenceDrawer_34}
            />
            <span className="text-[11px] text-muted-foreground">{reason.length}/500</span>
          </label>
          {canDraft && (
            <AiOnly>
              <OutreachPanel scope={scope} pid={pid} onText={setOutreach} />
            </AiOnly>
          )}
          {err && (
            <p role="alert" className="mt-1 text-[12px] text-destructive">
              {err}
            </p>
          )}
          <div className="mt-3 flex items-center justify-between">
            <SourceNote />
            <Button
              variant="unstyled"
              size="unstyled"
              onClick={submit}
              disabled={record.isPending}
              className="rounded-md bg-primary px-4 py-2 text-[14px] font-medium text-primary-foreground hover:bg-primary/90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-60"
            >
              {record.isPending ? "Saving…" : isSell ? "Send proposal" : "Save decision"}
            </Button>
          </div>
        </>
      )}
      <div className="mt-4">
        <div className="eyebrow mb-2">History for {pid}</div>
        {history.data?.decisions.length ? (
          <ul className="space-y-1.5 text-[13px]">
            {history.data.decisions.map((d) => (
              <li key={d.id} className="rounded-md bg-muted px-3 py-2">
                <span className="font-medium capitalize">{d.decision}</span> · {d.action_shown} ·{" "}
                {d.display_name} ({d.role}) ·{" "}
                <span className="tnum text-muted-foreground">
                  {d.ts.replace("T", " ").slice(0, 16)} UTC
                </span>
                {d.status !== "final" && (
                  <div className="text-[12px] font-medium">
                    {STATUS_LABEL[d.status]}
                    {d.reviewed_name ? ` · ${d.reviewed_name}` : ""}
                  </div>
                )}
                {d.reason && <div className="text-muted-foreground">{d.reason}</div>}
                {d.review_reason && (
                  <div className="text-muted-foreground">Review: {d.review_reason}</div>
                )}
                {d.status === "pending_approval" && role === "supervisor" && me && (
                  <ReviewProposal d={d} myId={me.user.id} />
                )}
                {d.status === "pending_approval" && role !== "supervisor" && (
                  <div className="text-[12px] text-muted-foreground">
                    Supervisor approval required.
                  </div>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-[13px] text-muted-foreground">
            No decisions recorded for this customer.
          </p>
        )}
      </div>
    </Sec>
  );
}

export function EvidenceDrawer() {
  const { s, set } = useSignal();
  const scope = { dataset: s.dataset, asOf: s.asOf };
  const id = s.selected;
  const cust = useCustomer(scope, s.selectedDataset === s.dataset ? id : "");
  const summary = useSummary(scope);
  const auditInfo = useAudit(scope, 20);
  const c = cust.data ?? null;
  const info = c?.info ?? { segment: null, branch: null, currency: null };
  const a = c?.audit ?? null;
  const txns = toTxns(c?.timeline ?? null);
  const role = summary.data?.role ?? "test";
  const period: Period = {
    key: role === "evidence_demo" ? "demo" : role,
    label: role,
    role,
    score: dayOf(s.asOf),
    end: dayOf(s.asOf) + 90,
    cutoff: s.asOf,
    windowEnd: "",
    evaluated: role !== "evidence_demo",
    eligible: 0,
    prevalence: null,
    evidence: { Adequate: 0, Limited: 0, Insufficient: 0 },
    abstention: 0,
    reactivation: 0,
  };
  const rh = c ? rhythmOf(c.rhythm, c.decision, period.score, role === "test") : null;
  const row = { isLoading: cust.isLoading };
  const w = c?.decision ?? null;
  const canDecide = s.dataset === DEFAULT_DATASET && s.asOf === DEFAULT_AS_OF;
  const dataEnd = summary.data?.dates["data_end"];
  const recent = txns
    ? [...txns].sort((x, y) => y.day - x.day).slice(0, meta.transactionLimit)
    : [];
  return (
    <Sheet open={s.drawer} onOpenChange={(o) => set({ drawer: o })}>
      <SheetContent
        side="right"
        className="w-[640px] max-w-[94vw] overflow-y-auto p-0 sm:max-w-[640px]"
      >
        <SheetHeader className="border-b border-border px-6 py-5 text-left">
          <div className="eyebrow">{meta.labels.EvidenceDrawer_1}</div>
          <SheetTitle className="text-[24px] font-semibold tnum text-gold-ink">{id}</SheetTitle>
          <SheetDescription className="text-[13px]">
            {[info.segment, info.branch, info.currency && `${info.currency} account`]
              .filter(Boolean)
              .join(" · ")}
            {" · data as of "}
            {dataEnd ? fmtIso(dataEnd) : "—"}
          </SheetDescription>
        </SheetHeader>
        <div className="space-y-5 px-6 py-5">
          <Sec title="Recommended action and decision trace">
            {row.isLoading ? (
              <p className="text-[13px] text-muted-foreground">Loading decision trace…</p>
            ) : w ? (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  <ActionTag a={w.action as ActionKind} />
                  <EvidenceTag e={w.evidence} />
                  <ExperimentalTag labels={w.experimental} />
                  {w.early_warning && <EarlyWarningBadge />}
                  <span className="ml-auto rounded bg-muted px-2 py-0.5 font-mono text-[12px]">
                    {w.rule_id}
                  </span>
                </div>
                <p className="mt-2 text-[14px] leading-relaxed">{w.reason}</p>
                {w.suggested_product && (
                  <p className="mt-1 text-[13px]">
                    Suggested product: <b>{w.suggested_product}</b> (staff confirm every offer)
                  </p>
                )}
                {(() => {
                  const keys = ACTION_GATES[w.action] ?? [];
                  const why = w.gates.filter(
                    (g) =>
                      keys.includes(g.name) ||
                      (g.name === "account_restriction" && g.passed === false),
                  );
                  const other = w.gates.filter((g) => !why.includes(g));
                  return (
                    <>
                      <div className="eyebrow mt-3 mb-1">
                        {why.length ? `Why ${w.action}` : "Why Wait: no other rule matched"}
                      </div>
                      {why.length > 0 && (
                        <ul className="divide-y divide-border rounded-lg border border-border text-[13px]">
                          {why.map((g) => (
                            <GateRow key={g.name} g={g} />
                          ))}
                        </ul>
                      )}
                      {other.length > 0 && (
                        <details className="mt-2" open={!why.length}>
                          <summary className="cursor-pointer select-none text-[13px] text-muted-foreground">
                            Other rules checked ({other.length})
                          </summary>
                          <ul className="mt-1 divide-y divide-border rounded-lg border border-border text-[13px]">
                            {other.map((g) => (
                              <GateRow key={g.name} g={g} />
                            ))}
                          </ul>
                        </details>
                      )}
                    </>
                  );
                })()}
                <p className="mt-2 text-[12px] text-muted-foreground">
                  Rules are evaluated in order; the first match wins. Every rule is checked and
                  shown. Worklist position {fmt(w.rank_usd)} (USD activity order).
                </p>
                {(c?.module_evidence ?? []).length > 0 && (
                  <div
                    className="mt-3 rounded-lg border border-border px-3 py-2.5"
                    data-testid="module-evidence"
                  >
                    <div className="eyebrow mb-1">Module evidence</div>
                    <ul className="list-disc space-y-0.5 pl-5 text-[13px]">
                      {(c?.module_evidence ?? []).map((t) => (
                        <li key={t}>{t}</li>
                      ))}
                    </ul>
                  </div>
                )}
                {(w.what_would_change ?? []).length > 0 && (
                  <div
                    className="mt-3 rounded-lg bg-muted px-3 py-2.5"
                    data-testid="what-would-change"
                  >
                    <div className="eyebrow mb-1">What would change this decision</div>
                    <ul className="list-disc space-y-0.5 pl-5 text-[13px]">
                      {(w.what_would_change ?? []).map((t) => (
                        <li key={t}>{t}</li>
                      ))}
                    </ul>
                    <p className="mt-1 text-[11px] text-muted-foreground">
                      The smallest change in each driver that changes the action, computed by
                      re-running the engine's rules. Explains the rule; it is not a prediction.
                    </p>
                  </div>
                )}
              </>
            ) : (
              <>
                <p className="text-[14px] text-muted-foreground">{meta.fallbackRule}</p>
                {(c?.module_evidence ?? []).length > 0 && (
                  <ul
                    className="mt-2 list-disc space-y-0.5 pl-5 text-[13px]"
                    data-testid="module-evidence"
                  >
                    {(c?.module_evidence ?? []).map((t) => (
                      <li key={t}>{t}</li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </Sec>

          {w && (
            <Sec title="Value profile">
              <div className="grid grid-cols-3 gap-3 text-[14px]">
                <div className="rounded-lg border border-border p-3">
                  <div className="eyebrow">Tier within segment</div>
                  <div className="mt-1 font-semibold">{w.tier_segment ?? "—"}</div>
                </div>
                <div className="rounded-lg border border-border p-3">
                  <div className="eyebrow">Consistency</div>
                  <div className="mt-1 font-semibold">{w.consistency}</div>
                </div>
                <div className="rounded-lg border border-border p-3">
                  <div className="eyebrow">Products held</div>
                  <div className="mt-1 font-semibold">{w.n_products ?? "Not available"}</div>
                </div>
              </div>
              <p className="mt-2 text-[12px] text-muted-foreground">
                90-day activity US${fmt(w.usd_value_90 ?? 0, 2)} (raw {fmt(w.raw_value_90, 2)}).
              </p>
            </Sec>
          )}
          <p className="rounded-md bg-muted px-3 py-2 text-[12px] text-muted-foreground">
            Customer attributes are current positions, not history.
          </p>

          <Sec title={`Rhythm at ${fmtDay(period.score)}`}>
            <p className="mb-2 text-[12px] text-muted-foreground">{meta.outcomeDefinition}</p>
            <Timeline id={id} p={period} rh={rh} txns={txns} />
          </Sec>

          <Sec title="Conversion evidence">
            {a ? (
              <div className="mb-3 grid grid-cols-3 gap-3">
                <div className="rounded-lg border border-border p-3">
                  <div className="eyebrow">{meta.labels.EvidenceDrawer_5}</div>
                  <div className="mt-1 text-[20px] font-semibold tnum">#{fmt(a.raw_rank)}</div>
                  <div className="text-[12px] text-muted-foreground tnum">
                    {fmt(a.native_total, 2)} {a.currency}
                  </div>
                </div>
                <div className="flex items-center justify-center text-muted-foreground">
                  <ArrowRight className="size-5" />
                </div>
                <div className="rounded-lg border border-gold/60 bg-gold-soft p-3">
                  <div className="eyebrow">{meta.labels.EvidenceDrawer_7}</div>
                  <div className="mt-1 text-[20px] font-semibold tnum text-primary">
                    #{fmt(a.usd_rank)}
                  </div>
                  <div className="text-[12px] text-muted-foreground tnum">
                    US${fmt(a.usd_total, 2)}
                  </div>
                </div>
              </div>
            ) : (
              <p className="mb-3 text-[13px] text-muted-foreground">
                {auditInfo.data?.enabled ? (
                  <>
                    Not in the currency audit: no completed POS purchases or bill payments between{" "}
                    {fmtIso(auditInfo.data.window[0])} and {fmtIso(auditInfo.data.window[1])} (
                    {fmt(auditInfo.data.customers)} customers audited).
                  </>
                ) : (
                  "Currency audit not available for this dataset."
                )}
              </p>
            )}
            {txns ? (
              <>
                <table className="w-full text-[13px]">
                  <thead>
                    <tr className="border-b border-border text-left">
                      <th className="eyebrow py-1.5">{meta.labels.EvidenceDrawer_24}</th>
                      <th className="eyebrow py-1.5">{meta.labels.EvidenceDrawer_25}</th>
                      <th className="eyebrow py-1.5 text-right">{meta.labels.EvidenceDrawer_26}</th>
                      <th className="eyebrow py-1.5 text-right">{meta.labels.EvidenceDrawer_27}</th>
                      <th className="eyebrow py-1.5 text-right">{meta.labels.EvidenceDrawer_28}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {recent.map((t, i) => (
                      <tr key={i} className="border-b border-border/70 last:border-0">
                        <td className="py-1.5 tnum">{fmtDay(t.day)}</td>
                        <td className={cn("py-1.5", !t.qualifying && "text-muted-foreground")}>
                          {t.type}
                          {!t.qualifying && " (not qualifying)"}
                        </td>
                        <td className="py-1.5 text-right tnum">
                          {fmt(t.amount, 2)} <CcyChip c={t.currency} />
                        </td>
                        <td className="py-1.5 text-right tnum">
                          {t.rate === null ? "—" : t.rate.toFixed(5)}
                        </td>
                        <td className="py-1.5 text-right tnum">
                          {t.usd === null ? "—" : fmt(t.usd, 2)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p className="mt-2 text-[12px] text-muted-foreground">
                  {recent.length} most recent of {fmt(txns.length)} exported transactions.{" "}
                  {meta.conversion}
                </p>
              </>
            ) : (
              <p className="rounded-lg bg-muted px-4 py-3 text-[13px] text-muted-foreground">
                {meta.noTransactions}
              </p>
            )}
          </Sec>

          {w && (
            <AiOnly>
              <Sec title="AI explanation">
                <CaseNoteCard scope={scope} pid={id} />
              </Sec>
            </AiOnly>
          )}
          {w && canDecide && <DecisionPanel pid={id} action={w.action} />}
          {w && !canDecide && (
            <p className="rounded-md bg-muted px-3 py-2 text-[13px] text-muted-foreground">
              Decisions can be recorded on the default dataset and scoring date ({DEFAULT_DATASET},{" "}
              {fmtIso(DEFAULT_AS_OF)}).
            </p>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
