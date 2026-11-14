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
  ACTION_BY_ID,
  ACTION_KINDS,
  BY_ID,
  CUTOFF,
  POS_RAW,
  POS_USD,
  meta,
  evaluation,
  rhythmAt,
  fmt,
  fmtDay,
  type ActionKind,
} from "@/lib/signal/data";
import { ActionTag, CcyChip, EvidenceTag, Illustrative, selectCls } from "./bits";
import { cn } from "@/lib/utils";

const Sec = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <section className="border-t border-border pt-4">
    <h3 className="eyebrow mb-3">{title}</h3>
    {children}
  </section>
);

export function EvidenceDrawer() {
  const { s, set } = useSignal();
  const c = BY_ID.get(s.selected) ?? BY_ID.get(meta.featuredId);
  const a = c
    ? (ACTION_BY_ID.get(c.id) ?? {
        c,
        rh: rhythmAt(c, evaluation.periods[2]?.score ?? 0),
        action: "Wait" as ActionKind,
        priority: "Normal",
        reason: meta.detailNote,
        rule: meta.fallbackRule,
        ratio: null,
      })
    : undefined;
  const [decision, setDecision] = useState<Decision["decision"]>("Accepted");
  const [alt, setAlt] = useState<ActionKind>("Wait");
  const [reason, setReason] = useState("");
  const [err, setErr] = useState(false);
  useEffect(() => {
    setDecision("Accepted");
    setReason("");
    setErr(false);
    setAlt(a?.action === "Wait" ? "Help" : "Wait");
  }, [c?.id, a?.action]);
  if (!c || !a) return null;
  const txns = [...c.txns].sort((x, y) => y.day - x.day).slice(0, meta.transactionLimit);
  const save = () => {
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
          customer: c.id,
          decision,
          action: decision === "Revised" ? alt : a.action,
          reason: reason.trim(),
        },
        ...s.decisions,
      ],
    });
    toast.success(meta.labels.EvidenceDrawer_102);
    setReason("");
  };
  const go = (tab: "rhythm" | "actions") => set({ tab, drawer: false });
  return (
    <Sheet open={s.drawer} onOpenChange={(o) => set({ drawer: o })}>
      <SheetContent
        side="right"
        className="w-[600px] max-w-[92vw] sm:max-w-[600px] overflow-y-auto p-0"
      >
        <SheetHeader className="border-b border-border px-6 py-5 text-left">
          <div className="eyebrow">{meta.labels.EvidenceDrawer_1}</div>
          <SheetTitle className="text-[24px] font-semibold tnum text-gold-ink">{c.id}</SheetTitle>
          <SheetDescription className="text-[13px]">
            {c.segment} {meta.labels.EvidenceDrawer_2} {c.branch} {meta.labels.EvidenceDrawer_3}
            {meta.labels.EvidenceDrawer_103}
            {c.currency} {meta.labels.EvidenceDrawer_4} {fmtDay(CUTOFF)}
          </SheetDescription>
        </SheetHeader>
        <div className="space-y-5 px-6 py-5">
          <div className="grid grid-cols-3 gap-3">
            <div className="rounded-lg border border-border p-3">
              <div className="eyebrow">{meta.labels.EvidenceDrawer_5}</div>
              <div className="mt-1 text-[22px] font-semibold tnum">
                {meta.labels.EvidenceDrawer_6}
                {c.rawRank}
              </div>
              <div className="text-[12px] text-muted-foreground tnum">
                {fmt(c.rawValue)} {c.currency}
              </div>
            </div>
            <div className="flex items-center justify-center text-muted-foreground">
              <ArrowRight className="size-5" />
            </div>
            <div className="rounded-lg border border-gold/60 bg-gold-soft p-3">
              <div className="eyebrow">{meta.labels.EvidenceDrawer_7}</div>
              <div className="mt-1 text-[22px] font-semibold tnum text-primary">
                {meta.labels.EvidenceDrawer_8}
                {c.usdRank}
              </div>
              <div className="text-[12px] text-muted-foreground tnum">
                {meta.labels.EvidenceDrawer_9}
                {fmt(c.usdValue)}
              </div>
            </div>
          </div>
          <div className="flex gap-2">
            <Button
              variant="unstyled"
              size="unstyled"
              onClick={() => go("rhythm")}
              className="inline-flex items-center gap-2 rounded-md border border-border px-3 py-1.5 text-[13px] font-medium hover:bg-accent"
            >
              <Activity className="size-4" />
              {meta.labels.EvidenceDrawer_10}
              {meta.labels.EvidenceDrawer_104}
            </Button>
            <Button
              variant="unstyled"
              size="unstyled"
              onClick={() => go("actions")}
              className="inline-flex items-center gap-2 rounded-md border border-border px-3 py-1.5 text-[13px] font-medium hover:bg-accent"
            >
              <ListChecks className="size-4" />
              {meta.labels.EvidenceDrawer_11}
              {meta.labels.EvidenceDrawer_105}
            </Button>
          </div>

          <Sec title={meta.labels.EvidenceDrawer_12}>
            <div className="flex items-center gap-3">
              <ActionTag a={a.action} />
              <span className="text-[13px] text-muted-foreground">
                {meta.labels.EvidenceDrawer_13} <b className="text-foreground">{a.priority}</b>
              </span>
              <EvidenceTag e={a.rh.evidence} />
            </div>
            <p className="mt-2 text-[14px] leading-relaxed">{a.reason}</p>
            <div className="mt-2 rounded-md bg-muted px-3 py-2 font-mono text-[12px]">
              {meta.labels.EvidenceDrawer_14} {a.rule}
            </div>
          </Sec>

          <Sec title={meta.labels.EvidenceDrawer_15}>
            <div className="grid grid-cols-2 gap-3 text-[14px]">
              <div className="rounded-lg border border-border p-3">
                <div className="eyebrow">{meta.labels.EvidenceDrawer_16}</div>
                <div className="mt-1 font-semibold">{a.priority}</div>
                <div className="text-[12px] text-muted-foreground">
                  {a.rh.recency ?? "—"} {meta.labels.EvidenceDrawer_17}
                  {meta.labels.EvidenceDrawer_106}
                  {a.ratio !== null && ` · ${a.ratio.toFixed(1)}× usual gap`}
                </div>
              </div>
              <div className="rounded-lg border border-dashed border-border p-3">
                <div className="eyebrow">{meta.labels.EvidenceDrawer_18}</div>
                <div className="mt-1 font-semibold">
                  {a.rh.evidence === "Insufficient"
                    ? meta.labels.EvidenceDrawer_107
                    : a.rh.riskBand}
                </div>
                <div className="text-[12px] text-muted-foreground">
                  {meta.labels.EvidenceDrawer_19}
                  {meta.labels.EvidenceDrawer_108}
                </div>
              </div>
            </div>
            <div className="mt-3 grid grid-cols-4 gap-2 text-[13px] tnum">
              {[
                [meta.labels.EvidenceDrawer_109, a.rh.count],
                [
                  meta.labels.EvidenceDrawer_110,
                  a.rh.median !== null ? `${a.rh.median.toFixed(0)} d` : "—",
                ],
                [meta.labels.EvidenceDrawer_111, a.rh.iqr !== null ? `IQR ${a.rh.iqr} d` : "—"],
                [meta.labels.EvidenceDrawer_112, `${POS_RAW.get(c.id)} → ${POS_USD.get(c.id)}`],
              ].map(([l, v]) => (
                <div key={String(l)}>
                  <div className="eyebrow">{l}</div>
                  {v}
                </div>
              ))}
            </div>
          </Sec>

          <p className="text-[13px] text-muted-foreground">
            {a.rh.count} {meta.labels.EvidenceDrawer_20} {a.rh.span} {meta.labels.EvidenceDrawer_21}
            {meta.labels.EvidenceDrawer_113}
            {a.rh.iqr ?? "Not estimated"}
            {meta.labels.EvidenceDrawer_22}
            {meta.labels.EvidenceDrawer_114}
          </p>
          <Sec title={meta.labels.EvidenceDrawer_23}>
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
                {txns.map((t) => (
                  <tr
                    key={t.id}
                    className={cn(
                      "border-b border-border/70 last:border-0",
                      t.rate === null && "bg-danger-soft",
                    )}
                  >
                    <td className="py-1.5 tnum">{fmtDay(t.day)}</td>
                    <td className="py-1.5">{t.type}</td>
                    <td className="py-1.5 text-right tnum">
                      {fmt(t.native, 2)} <CcyChip c={t.currency} />
                    </td>
                    <td className="py-1.5 text-right tnum">
                      {t.rate === null ? meta.labels.EvidenceDrawer_115 : t.rate.toFixed(2)}
                    </td>
                    <td className="py-1.5 text-right tnum">
                      {t.usd === null ? (
                        <span className="text-destructive">{meta.labels.EvidenceDrawer_29}</span>
                      ) : (
                        fmt(t.usd, 2)
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-2 text-[12px] text-muted-foreground">{meta.conversion}</p>
            <p className="mt-2 text-[12px] text-muted-foreground">{meta.transactionNote}</p>
          </Sec>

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
                  {ACTION_KINDS.filter((k) => k !== a.action).map((k) => (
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
              <Illustrative />
              <Button
                variant="unstyled"
                size="unstyled"
                onClick={save}
                className="rounded-md bg-primary px-4 py-2 text-[14px] font-medium text-primary-foreground hover:bg-primary/90"
              >
                {meta.labels.EvidenceDrawer_36}
                {meta.labels.EvidenceDrawer_119}
              </Button>
            </div>
          </Sec>
        </div>
      </SheetContent>
    </Sheet>
  );
}
