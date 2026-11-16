import { Button } from "@/components/ui/button";
import { useEffect, useState } from "react";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Activity, ListChecks, ArrowRight, Check, X, Minus } from "lucide-react";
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
  loadStaffName,
  saveStaffName,
  useDecisions,
  useRecordDecision,
  useAudit,
  useCustomer,
  useStoreMode,
  useSummary,
  type DecisionApi,
} from "@/lib/signal/api-client";
import { ActionTag, CcyChip, EvidenceTag, SourceNote } from "./bits";
import { EarlyWarningBadge, ExperimentalTag } from "./ActionsView";
import { Timeline } from "./RhythmView";
import { cn } from "@/lib/utils";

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
};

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

function DecisionPanel({ pid, action }: { pid: string; action: string }) {
  const [decision, setDecision] = useState<DecisionApi["decision"]>("approve");
  const [reason, setReason] = useState("");
  const [staff, setStaff] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const record = useRecordDecision();
  const history = useDecisions(pid, 50);
  const storeMode = useStoreMode();
  useEffect(() => setStaff(loadStaffName()), []);
  useEffect(() => {
    setDecision("approve");
    setReason("");
    setErr(null);
  }, [pid]);
  const needsReason = decision !== "approve";
  const submit = () => {
    if (!staff.trim()) return setErr("Enter your name before saving.");
    if (needsReason && !reason.trim()) return setErr("A reason is required to reject or defer.");
    saveStaffName(staff.trim());
    record.mutate(
      { pid, action_shown: action, decision, reason: reason.trim(), staff_name: staff.trim() },
      {
        onSuccess: (r) => {
          toast.success(
            r.store === "memory"
              ? "Decision recorded (demo mode: not saved). No customer contacted."
              : "Decision recorded. No customer contacted.",
          );
          setReason("");
          setErr(null);
        },
        onError: (e) => setErr(e.message),
      },
    );
  };
  return (
    <Sec title="Record a decision">
      {storeMode.data === "memory" && (
        <p
          role="status"
          className="mb-3 rounded-md bg-warning-soft px-3 py-2 text-[13px] font-medium text-warning"
        >
          Demo mode: decisions are not saved.
        </p>
      )}
      <div role="radiogroup" aria-label="Decision" className="flex gap-2">
        {DECISION_OPTIONS.map(({ value, label }) => (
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
      </div>
      <label className="mt-3 block">
        <span className="eyebrow">Staff name</span>
        <input
          value={staff}
          maxLength={100}
          onChange={(e) => setStaff(e.target.value)}
          className="mt-1 h-9 w-full rounded-md border border-input bg-card px-3 text-[14px]"
          placeholder="Remembered on this device"
        />
      </label>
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
          {record.isPending ? "Saving…" : "Save decision"}
        </Button>
      </div>
      <div className="mt-4">
        <div className="eyebrow mb-2">History for {pid}</div>
        {history.data?.decisions.length ? (
          <ul className="space-y-1.5 text-[13px]">
            {history.data.decisions.map((d) => (
              <li key={d.id} className="rounded-md bg-muted px-3 py-2">
                <span className="font-medium capitalize">{d.decision}</span> · {d.action_shown} ·{" "}
                {d.staff_name} ·{" "}
                <span className="tnum text-muted-foreground">
                  {d.ts.replace("T", " ").slice(0, 16)} UTC
                </span>
                {d.reason && <div className="text-muted-foreground">{d.reason}</div>}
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
  const go = (tab: "rhythm" | "actions") => set({ tab, drawer: false, period: "test" });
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
          <div className="flex gap-2">
            <Button
              variant="unstyled"
              size="unstyled"
              onClick={() => go("rhythm")}
              className="inline-flex items-center gap-2 rounded-md border border-border px-3 py-1.5 text-[13px] font-medium hover:bg-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
            >
              <Activity className="size-4" />
              {meta.labels.EvidenceDrawer_10}
            </Button>
            <Button
              variant="unstyled"
              size="unstyled"
              onClick={() => go("actions")}
              className="inline-flex items-center gap-2 rounded-md border border-border px-3 py-1.5 text-[13px] font-medium hover:bg-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
            >
              <ListChecks className="size-4" />
              {meta.labels.EvidenceDrawer_11}
            </Button>
          </div>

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
                <ul className="mt-3 divide-y divide-border rounded-lg border border-border text-[13px]">
                  {w.gates.map((g) => (
                    <li key={g.name} className="flex items-start gap-2 px-3 py-2">
                      <GateIcon passed={g.passed} />
                      <span className="w-40 shrink-0 font-medium">
                        {GATE_LABEL[g.name] ?? g.name}
                      </span>
                      <span className="text-muted-foreground">{g.detail}</span>
                    </li>
                  ))}
                </ul>
                <p className="mt-2 text-[12px] text-muted-foreground">
                  Rules are evaluated in order; the first match wins. Every gate is shown, pass or
                  fail. Worklist position {fmt(w.rank_raw)} (raw value) → {fmt(w.rank_usd)} (USD
                  value).
                </p>
              </>
            ) : (
              <p className="text-[14px] text-muted-foreground">{meta.fallbackRule}</p>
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
