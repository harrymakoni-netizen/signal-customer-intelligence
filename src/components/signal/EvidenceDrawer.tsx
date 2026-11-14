import { Button } from "@/components/ui/button";
import { useEffect, useState } from "react";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Activity, ListChecks, ArrowRight } from "lucide-react";
import { toast } from "sonner";
import { useSignal, type Decision } from "@/lib/signal/store";
import {
  ACTION_KINDS,
  AUDIT_BY_ID,
  CUTOFF,
  TEST_PERIOD,
  TEST_SCORING_LABEL,
  TX_BY_ID,
  WORK_BY_ID,
  audit,
  customerInfo,
  dayOf,
  evaluation,
  meta,
  rhythmAt,
  ruleFor,
  fmt,
  fmtDay,
  type ActionKind,
} from "@/lib/signal/data";
import { ActionTag, CcyChip, EvidenceTag, SourceNote, selectCls } from "./bits";
import { cn } from "@/lib/utils";

const Sec = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <section className="border-t border-border pt-4">
    <h3 className="eyebrow mb-3">{title}</h3>
    {children}
  </section>
);

export function EvidenceDrawer() {
  const { s, set } = useSignal();
  const id = customerInfo(s.selected) ? s.selected : meta.featuredId;
  const info = customerInfo(id);
  const a = AUDIT_BY_ID.get(id),
    w = WORK_BY_ID.get(id),
    rh = rhythmAt(id, TEST_PERIOD),
    txns = TX_BY_ID.get(id);
  const [decision, setDecision] = useState<Decision["decision"]>("Accepted");
  const [alt, setAlt] = useState<ActionKind>("Wait");
  const [reason, setReason] = useState("");
  const [err, setErr] = useState(false);
  useEffect(() => {
    setDecision("Accepted");
    setReason("");
    setErr(false);
    setAlt(w?.action === "Wait" ? "Help" : "Wait");
  }, [id, w?.action]);
  if (!info) return null;
  const recent = txns
    ? [...txns].sort((x, y) => y.day - x.day).slice(0, meta.transactionLimit)
    : [];
  const save = () => {
    if (!w) return;
    if (!reason.trim()) {
      setErr(true);
      return;
    }
    const ts = new Date().toLocaleString(meta.labels.EvidenceDrawer_101, {
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    set({
      decisions: [
        {
          ts,
          customer: id,
          decision,
          action: decision === "Revised" ? alt : w.action,
          reason: reason.trim(),
        },
        ...s.decisions,
      ],
    });
    toast.success(meta.labels.EvidenceDrawer_102);
    setReason("");
  };
  const go = (tab: "rhythm" | "actions") => set({ tab, drawer: false, period: "test" });
  return (
    <Sheet open={s.drawer} onOpenChange={(o) => set({ drawer: o })}>
      <SheetContent
        side="right"
        className="w-[600px] max-w-[92vw] sm:max-w-[600px] overflow-y-auto p-0"
      >
        <SheetHeader className="border-b border-border px-6 py-5 text-left">
          <div className="eyebrow">{meta.labels.EvidenceDrawer_1}</div>
          <SheetTitle className="text-[24px] font-semibold tnum text-gold-ink">{id}</SheetTitle>
          <SheetDescription className="text-[13px]">
            {[info.segment, info.branch, info.currency && `${info.currency} account`]
              .filter(Boolean)
              .join(" · ")}
            {" · data as of "}
            {fmtDay(CUTOFF)}
          </SheetDescription>
        </SheetHeader>
        <div className="space-y-5 px-6 py-5">
          {a ? (
            <div className="grid grid-cols-3 gap-3">
              <div className="rounded-lg border border-border p-3">
                <div className="eyebrow">{meta.labels.EvidenceDrawer_5}</div>
                <div className="mt-1 text-[22px] font-semibold tnum">#{fmt(a.raw_rank)}</div>
                <div className="text-[12px] text-muted-foreground tnum">
                  {fmt(a.native_total, 2)} {a.currency}
                </div>
              </div>
              <div className="flex items-center justify-center text-muted-foreground">
                <ArrowRight className="size-5" />
              </div>
              <div className="rounded-lg border border-gold/60 bg-gold-soft p-3">
                <div className="eyebrow">{meta.labels.EvidenceDrawer_7}</div>
                <div className="mt-1 text-[22px] font-semibold tnum text-primary">
                  #{fmt(a.usd_rank)}
                </div>
                <div className="text-[12px] text-muted-foreground tnum">
                  US${fmt(a.usd_total, 2)}
                </div>
              </div>
            </div>
          ) : (
            <p className="rounded-lg bg-muted px-4 py-3 text-[13px] text-muted-foreground">
              Not in the currency audit: no completed POS purchases or bill payments between{" "}
              {fmtDay(dayOf(audit.window[0] ?? ""))} and {fmtDay(dayOf(audit.window[1] ?? ""))} (
              {fmt(audit.customersCompared)} customers audited).
            </p>
          )}
          <div className="flex gap-2">
            <Button
              variant="unstyled"
              size="unstyled"
              onClick={() => go("rhythm")}
              className="inline-flex items-center gap-2 rounded-md border border-border px-3 py-1.5 text-[13px] font-medium hover:bg-accent"
            >
              <Activity className="size-4" />
              {meta.labels.EvidenceDrawer_10}
            </Button>
            <Button
              variant="unstyled"
              size="unstyled"
              onClick={() => go("actions")}
              className="inline-flex items-center gap-2 rounded-md border border-border px-3 py-1.5 text-[13px] font-medium hover:bg-accent"
            >
              <ListChecks className="size-4" />
              {meta.labels.EvidenceDrawer_11}
            </Button>
          </div>

          <Sec title={meta.labels.EvidenceDrawer_12}>
            {w ? (
              <>
                <div className="flex items-center gap-3">
                  <ActionTag a={w.action} />
                  <span className="text-[13px] text-muted-foreground">
                    {meta.labels.EvidenceDrawer_13} <b className="text-foreground">{w.riskBand}</b>
                  </span>
                  <EvidenceTag e={w.evidence} />
                </div>
                <p className="mt-2 text-[14px] leading-relaxed">{w.reason}</p>
                <div className="mt-2 rounded-md bg-muted px-3 py-2 font-mono text-[12px]">
                  {meta.labels.EvidenceDrawer_14} {ruleFor(w.action)}
                </div>
              </>
            ) : (
              <p className="text-[14px] text-muted-foreground">{meta.fallbackRule}</p>
            )}
          </Sec>

          {w && (
            <Sec title={meta.labels.EvidenceDrawer_15}>
              <div className="grid grid-cols-2 gap-3 text-[14px]">
                <div className="rounded-lg border border-border p-3">
                  <div className="eyebrow">{meta.labels.EvidenceDrawer_16}</div>
                  <div className="mt-1 font-semibold">{w.riskBand}</div>
                  <div className="text-[12px] text-muted-foreground">
                    {w.recency} days silent · {w.overdueRatio.toFixed(1)}× usual gap · gap excess{" "}
                    {w.gapExcess.toFixed(1)}
                  </div>
                </div>
                <div className="rounded-lg border border-dashed border-border p-3">
                  <div className="eyebrow">XGBoost probability (not used)</div>
                  <div className="mt-1 font-semibold">Hidden</div>
                  <div className="text-[12px] text-muted-foreground">
                    {meta.labels.EvidenceDrawer_19} (Brier {evaluation.brier.toFixed(3)})
                  </div>
                </div>
              </div>
              <div className="mt-3 grid grid-cols-4 gap-2 text-[13px] tnum">
                {[
                  [meta.labels.EvidenceDrawer_109, fmt(w.nTotal)],
                  [
                    meta.labels.EvidenceDrawer_110,
                    w.medGap !== null ? `${w.medGap.toFixed(0)} d` : "Not estimated",
                  ],
                  [
                    meta.labels.EvidenceDrawer_111,
                    w.iqrGap !== null ? `IQR ${w.iqrGap} d` : "Not estimated",
                  ],
                  [meta.labels.EvidenceDrawer_112, `${fmt(w.rankRaw)} → ${fmt(w.rankUsd)}`],
                ].map(([l, v]) => (
                  <div key={String(l)}>
                    <div className="eyebrow">{l}</div>
                    {v}
                  </div>
                ))}
              </div>
              <p className="mt-3 text-[12px] text-muted-foreground">
                Worklist position: raw-value ordering → USD-value ordering. 90-day activity US$
                {fmt(w.usdValue, 2)} (raw {fmt(w.rawValue, 2)}), tier {w.tier}.
              </p>
            </Sec>
          )}

          {rh && (
            <p className="text-[13px] text-muted-foreground">
              At {TEST_SCORING_LABEL}: {fmt(rh.count)} {meta.labels.EvidenceDrawer_20} {rh.span}{" "}
              {meta.labels.EvidenceDrawer_21} {rh.iqr ?? "Not estimated"}
              {meta.labels.EvidenceDrawer_22}
            </p>
          )}
          <Sec title={meta.labels.EvidenceDrawer_23}>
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
                        <td className="py-1.5 text-right tnum">{t.rate.toFixed(5)}</td>
                        <td className="py-1.5 text-right tnum">{fmt(t.usd, 2)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p className="mt-2 text-[12px] text-muted-foreground">
                  {recent.length} most recent of {fmt(txns.length)} exported transactions.{" "}
                  {meta.conversion}
                </p>
                <p className="mt-2 text-[12px] text-muted-foreground">{meta.transactionNote}</p>
              </>
            ) : (
              <p className="rounded-lg bg-muted px-4 py-3 text-[13px] text-muted-foreground">
                {meta.noTransactions}
              </p>
            )}
          </Sec>

          {w && (
            <Sec title={meta.labels.EvidenceDrawer_30}>
              <div
                role="radiogroup"
                aria-label={meta.labels.EvidenceDrawer_31}
                className="flex gap-2"
              >
                {meta.decisionOptions.map(({ value, label }) => (
                  <Button
                    variant="unstyled"
                    size="unstyled"
                    key={value}
                    role="radio"
                    aria-checked={decision === value}
                    onClick={() => setDecision(value as Decision["decision"])}
                    className={cn(
                      "rounded-md border px-3 py-1.5 text-[13px] font-medium",
                      decision === value
                        ? "border-primary bg-primary text-primary-foreground"
                        : "border-border hover:bg-accent",
                    )}
                  >
                    {label}
                  </Button>
                ))}
              </div>
              {decision === "Revised" && (
                <label className="mt-3 flex items-center gap-2 text-[13px]">
                  <span className="eyebrow">{meta.labels.EvidenceDrawer_32}</span>
                  <select
                    className={selectCls}
                    value={alt}
                    onChange={(e) => setAlt(e.target.value as ActionKind)}
                  >
                    {ACTION_KINDS.filter((k) => k !== w.action).map((k) => (
                      <option key={k}>{k}</option>
                    ))}
                  </select>
                </label>
              )}
              <label className="mt-3 block">
                <span className="eyebrow">{meta.labels.EvidenceDrawer_33}</span>
                <textarea
                  value={reason}
                  onChange={(e) => {
                    setReason(e.target.value);
                    setErr(false);
                  }}
                  rows={3}
                  aria-invalid={err}
                  className={cn(
                    "mt-1 w-full rounded-md border bg-card px-3 py-2 text-[14px]",
                    err ? "border-destructive" : "border-input",
                  )}
                  placeholder={meta.labels.EvidenceDrawer_34}
                />
              </label>
              {err && (
                <p className="mt-1 text-[12px] text-destructive">{meta.labels.EvidenceDrawer_35}</p>
              )}
              <div className="mt-3 flex items-center justify-between">
                <SourceNote />
                <Button
                  variant="unstyled"
                  size="unstyled"
                  onClick={save}
                  className="rounded-md bg-primary px-4 py-2 text-[14px] font-medium text-primary-foreground hover:bg-primary/90"
                >
                  {meta.labels.EvidenceDrawer_36}
                </Button>
              </div>
            </Sec>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
