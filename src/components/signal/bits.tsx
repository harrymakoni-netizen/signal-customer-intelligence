import { Button } from "@/components/ui/button";
import type { ReactNode } from "react";
import { Info, LifeBuoy, ShoppingBag, Search, Hourglass, ShieldAlert } from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { meta, type ActionKind, type Evidence } from "@/lib/signal/data";

export function Tip({ text, children }: { text: string; children?: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        {children ?? (
          <Button
            variant="unstyled"
            size="unstyled"
            type="button"
            aria-label={text}
            className="inline-flex text-muted-foreground hover:text-foreground"
          >
            <Info className="size-3.5" />
          </Button>
        )}
      </TooltipTrigger>
      <TooltipContent className="max-w-xs text-[13px] leading-snug">{text}</TooltipContent>
    </Tooltip>
  );
}
export function SourceNote({ className }: { className?: string }) {
  return (
    <span className={cn("text-[11px] font-medium text-muted-foreground italic", className)}>
      {meta.source}
    </span>
  );
}
export function Kpi({
  label,
  value,
  note,
  tip,
}: {
  label: string;
  value: ReactNode;
  note?: ReactNode;
  tip?: string;
}) {
  return (
    <div className="flex-1 px-6 py-4 first:pl-0 border-l border-border first:border-l-0 min-w-0">
      <div className="eyebrow flex items-center gap-1.5">
        {label}
        {tip && <Tip text={tip} />}
      </div>
      <div className="mt-1.5 text-[26px] font-semibold text-primary tnum leading-tight">
        {value}
      </div>
      {note && <div className="mt-0.5 text-[12px] text-muted-foreground">{note}</div>}
    </div>
  );
}
export function KpiStrip({ children, footer }: { children: ReactNode; footer?: ReactNode }) {
  return (
    <section className="panel px-6 py-1">
      <div className="flex">{children}</div>
      {footer && <div className="border-t border-border py-2">{footer}</div>}
    </section>
  );
}
export function PageHead({ num, title, sub }: { num: string; title: string; sub: string }) {
  // section labels only, never numbers ("04 · Management" reads as "Management")
  const label = num.replace(/^\s*(tab\s*)?\d+\s*[·.:\-–]?\s*/i, "").trim();
  return (
    <div className="mb-6">
      {label && label.toLowerCase() !== title.toLowerCase() && (
        <div className="eyebrow text-primary">{label}</div>
      )}
      <h1 className="mt-1 text-[29px] font-semibold tracking-tight text-foreground">{title}</h1>
      <p className="mt-1.5 text-[15px] text-muted-foreground max-w-3xl">{sub}</p>
    </div>
  );
}
const evTone: Record<Evidence, string> = {
  Adequate: "bg-success-soft text-success",
  Limited: "bg-warning-soft text-warning",
  Insufficient: "bg-muted text-muted-foreground",
};
export function EvidenceTag({ e }: { e: Evidence }) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-md px-2 py-0.5 text-[12px] font-medium",
        evTone[e],
      )}
    >
      {e}
    </span>
  );
}
export const ACTION_ICON = {
  Help: LifeBuoy,
  "Service first": ShieldAlert,
  Sell: ShoppingBag,
  Investigate: Search,
  Wait: Hourglass,
} as const;
export function ActionTag({ a }: { a: ActionKind }) {
  const I = ACTION_ICON[a];
  return (
    <span className="inline-flex items-center gap-1.5 text-[14px] font-medium text-foreground">
      <I className="size-4 text-primary" />
      {a}
    </span>
  );
}
export function CcyChip({ c }: { c: string }) {
  return (
    <span className="inline-flex rounded border border-border bg-muted px-1.5 py-px text-[11px] font-semibold tracking-wide text-secondary-foreground">
      {c}
    </span>
  );
}
export function Panel({
  title,
  sub,
  right,
  children,
  className,
}: {
  title?: ReactNode;
  sub?: ReactNode;
  right?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("panel p-5", className)}>
      {title && (
        <header className="mb-4 flex items-start justify-between gap-4">
          <div>
            <h2 className="text-[16px] font-semibold text-foreground">{title}</h2>
            {sub && <p className="mt-0.5 text-[13px] text-muted-foreground">{sub}</p>}
          </div>
          {right}
        </header>
      )}
      {children}
    </section>
  );
}
export function Seg<T extends string | number>({
  options,
  value,
  onChange,
  label,
}: {
  options: { v: T; l: string; disabled?: boolean }[];
  value: T;
  onChange: (v: T) => void;
  label: string;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className="inline-flex rounded-lg border border-border bg-card p-0.5"
    >
      {options.map((o) => (
        <Button
          variant="unstyled"
          size="unstyled"
          key={String(o.v)}
          role="radio"
          aria-checked={value === o.v}
          disabled={o.disabled}
          onClick={() => onChange(o.v)}
          className={cn(
            "rounded-md px-3 py-1.5 text-[13px] font-medium transition-colors",
            value === o.v
              ? "bg-primary text-primary-foreground"
              : "text-secondary-foreground hover:bg-accent",
          )}
        >
          {o.l}
        </Button>
      ))}
    </div>
  );
}
export function Pager({
  page,
  pages,
  onChange,
  label,
}: {
  page: number;
  pages: number;
  onChange: (p: number) => void;
  label: ReactNode;
}) {
  return (
    <div className="flex items-center justify-between pt-3 text-[13px] text-muted-foreground">
      <span>{label}</span>
      <div className="flex items-center gap-2">
        <Button
          variant="unstyled"
          size="unstyled"
          className="rounded-md border border-border px-2.5 py-1 hover:bg-accent disabled:opacity-40"
          disabled={page <= 0}
          onClick={() => onChange(page - 1)}
        >
          {meta.labels.bits_1}
          {meta.labels.bits_101}
        </Button>
        <span className="tnum">
          {meta.labels.bits_2} {page + 1} {meta.labels.bits_3} {Math.max(1, pages)}
        </span>
        <Button
          variant="unstyled"
          size="unstyled"
          className="rounded-md border border-border px-2.5 py-1 hover:bg-accent disabled:opacity-40"
          disabled={page >= pages - 1}
          onClick={() => onChange(page + 1)}
        >
          {meta.labels.bits_4}
          {meta.labels.bits_102}
        </Button>
      </div>
    </div>
  );
}
export const selectCls =
  "h-9 rounded-md border border-input bg-card px-2.5 text-[13px] text-foreground";
