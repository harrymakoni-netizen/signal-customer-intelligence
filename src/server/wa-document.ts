// Documents the staff bot can send on WhatsApp: a report as PDF or CSV. Built from the same report functions as the
// report screens, so the figures are the same. Totals only: the bot never sends customer rows.
import type { Report } from "./reports";
import { reportCsv } from "./reports";
import { makePdf, type PdfLine } from "./simple-pdf";

export type DocFormat = "pdf" | "csv";
export interface BotDocument {
  format: DocFormat;
  filename: string;
  mime: string;
  bytes: Uint8Array;
  caption: string;
}

const MAX_CELL = 28;
const cell = (v: unknown, kind: string) => {
  if (v === null || v === undefined) return kind === "count" || kind === "usd" ? "<10" : "-";
  if (kind === "usd") return `US$${Number(v).toLocaleString("en-US")}`;
  if (kind === "pct") return `${(Number(v) * 100).toFixed(1)}%`;
  if (kind === "count") return Number(v).toLocaleString("en-US");
  return String(v);
};

/** The report as printable lines: a title, its notes, and a plain table with aligned columns. */
export function reportLines(r: Report): PdfLine[] {
  const rows = [...r.rows, ...(r.totals ? [r.totals] : [])].map((row) =>
    r.columns.map((c) => cell(row[c.key], c.kind).slice(0, MAX_CELL)),
  );
  const heads = r.columns.map((c) => c.label.slice(0, MAX_CELL));
  const widths = heads.map((h, i) => Math.max(h.length, ...rows.map((x) => x[i]!.length)));
  const fmt = (xs: string[]) =>
    xs
      .map((x, i) => x.padEnd(widths[i]!))
      .join("  ")
      .trimEnd();
  const lines: PdfLine[] = [
    { text: `SIGNAL: ${r.title}`, bold: true, size: 14 },
    { text: r.subtitle, size: 11 },
    { text: "" },
    ...r.notes.map((n) => ({ text: n, size: 8 })),
    { text: `Source: ${r.source}`, size: 8 },
    { text: "" },
    { text: fmt(heads), bold: true, size: 9 },
  ];
  for (const row of rows) lines.push({ text: fmt(row), size: 9 });
  lines.push({ text: "" });
  lines.push({
    text: "Totals only. No customer is named. Counts rounded to the nearest 5; groups under 10 shown as <10.",
    size: 8,
  });
  return lines;
}

export function buildDocument(r: Report, format: DocFormat, asOf: string): BotDocument {
  const base = `signal_${r.kind}_${asOf}`;
  if (format === "csv")
    return {
      format,
      filename: `${base}.csv`,
      mime: "text/csv",
      bytes: new TextEncoder().encode(reportCsv(r)),
      caption: `${r.title}: totals only`,
    };
  return {
    format,
    filename: `${base}.pdf`,
    mime: "application/pdf",
    bytes: makePdf(reportLines(r)),
    caption: `${r.title}: totals only`,
  };
}
