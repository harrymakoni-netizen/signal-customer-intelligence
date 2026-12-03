// A small, dependency-free PDF writer for text reports (A4, Helvetica, plain text lines).
// Only ASCII reaches the page: anything else is replaced, so the file always opens. Used for the staff bot's reports.

export interface PdfLine {
  text: string;
  bold?: boolean;
  size?: number; // points, default 10
}

const A4_W = 595;
const A4_H = 842;
const MARGIN = 50;

const ascii = (s: string) =>
  s
    .replace(/[–—]/g, "-")
    .replace(/[·•]/g, "-")
    .replace(/\u00a0/g, " ")
    .replace(/[^\x20-\x7e]/g, "?");
const esc = (s: string) =>
  ascii(s).replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");

/** Lines laid out top to bottom, paged on A4. Returns the PDF bytes. */
export function makePdf(lines: PdfLine[]): Uint8Array {
  const pages: string[][] = [[]];
  let y = A4_H - MARGIN;
  for (const l of lines) {
    const size = l.size ?? 10;
    const step = size * 1.5;
    if (y - step < MARGIN) {
      pages.push([]);
      y = A4_H - MARGIN;
    }
    y -= step;
    const font = l.bold ? "/F2" : "/F1";
    pages[pages.length - 1]!.push(
      `BT ${font} ${size} Tf ${MARGIN} ${y.toFixed(1)} Td (${esc(l.text)}) Tj ET`,
    );
  }
  // object ids: 1 catalog, 2 pages, 3 Helvetica, 4 Helvetica-Bold, then a page and its content per page
  const kids = pages.map((_, i) => `${5 + 2 * i} 0 R`).join(" ");
  const objs: string[] = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>",
  ];
  pages.forEach((content, i) => {
    const body = content.join("\n");
    objs.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${A4_W} ${A4_H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${6 + 2 * i} 0 R >>`,
    );
    objs.push(`<< /Length ${body.length} >>\nstream\n${body}\nendstream`);
  });
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) out += `${String(off).padStart(10, "0")} 00000 n \n`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(out);
}
