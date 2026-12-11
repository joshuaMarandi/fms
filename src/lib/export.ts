"use client";

import { brandLines, SYSTEM_NAME, type CompanyBrand } from "@/lib/branding";

export type ExportColumn = { key: string; header: string };
export type ExportRow = Record<string, unknown>;

/** A Total row at the end of an export, and how many records it covers when that is not its rows. */
export type ExportEnd = { total?: ExportRow; count?: number };

/** Who and what a document is for: printed in its header and footer. */
export type DocContext = {
  brand: CompanyBrand | null;
  printedBy: string;
  /** Optional second line under the title, for example the date range or filters. */
  subtitle?: string;
};

export function cellText(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "boolean") return v ? "Yes" : "No";
  if (Array.isArray(v)) return v.map(cellText).join(", ");
  if (typeof v === "object") return JSON.stringify(v);
  return String(v);
}

export function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const stamp = () =>
  new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Africa/Dar_es_Salaam" }).format(new Date());

export const safeName = (s: string) => s.replace(/[^\w\- ]+/g, "").trim().replace(/\s+/g, "-").toLowerCase() || "export";

const records = (n: number) => `${n.toLocaleString("en-US")} record${n === 1 ? "" : "s"}`;
const coversLine = (count: number, ctx?: DocContext) => [ctx?.subtitle, records(count)].filter(Boolean).join("   ·   ");

/** Per column: whole numbers, decimals or text (a column is numeric when every filled value is a number). */
function columnKinds(columns: ExportColumn[], rows: ExportRow[]): ("int" | "dec" | "text")[] {
  // Years, phone numbers, codes and numbers are labels, not amounts: no thousands separators.
  const label = /year|phone|mobile|code|\bno\b|number|^id$|_id$|#/i;
  return columns.map((c) => {
    if (label.test(c.key) || label.test(c.header)) return "text";
    let seen = false;
    let dec = false;
    let yearLike = true;
    for (const r of rows) {
      const v = r[c.key];
      if (v === null || v === undefined || v === "") continue;
      if (typeof v !== "number" || !Number.isFinite(v)) return "text";
      seen = true;
      if (!Number.isInteger(v)) dec = true;
      if (!Number.isInteger(v) || v < 1900 || v > 2100) yearLike = false;
    }
    if (!seen || yearLike) return "text";
    return dec ? "dec" : "int";
  });
}

// ---------------------------------------------------------------------------------------------
// CSV: plain data for other systems (no letterhead).
// ---------------------------------------------------------------------------------------------
export function exportCsv(columns: ExportColumn[], rows: ExportRow[], filename: string, end?: ExportEnd) {
  const esc = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  const lines = [columns.map((c) => esc(c.header)).join(",")];
  for (const r of end?.total ? [...rows, end.total] : rows) lines.push(columns.map((c) => esc(cellText(r[c.key]))).join(","));
  download(new Blob(["﻿" + lines.join("\n")], { type: "text/csv;charset=utf-8" }), `${safeName(filename)}.csv`);
}

// ---------------------------------------------------------------------------------------------
// Excel: the letterhead, a green title band, then the table in our colours. Only the headings stay
// fixed on screen; numbers stay numbers; a filter on the headings.
// ---------------------------------------------------------------------------------------------
export async function exportExcel(columns: ExportColumn[], rows: ExportRow[], filename: string, title?: string, ctx?: DocContext, end?: ExportEnd) {
  const { XBook } = await import("@/lib/xlsx-design");
  const docTitle = title ?? filename;
  const x = await XBook.open(docTitle, ctx);
  const ws = x.sheet(docTitle);
  const kinds = columnKinds(columns, rows);
  const sample = end?.total ? [end.total, ...rows.slice(0, 300)] : rows.slice(0, 300);
  const cols = columns.map((c, i) => {
    const longest = Math.max(...c.header.split("\n").map((h) => h.length), ...sample.map((r) => cellText(r[c.key]).length));
    const width = Math.min(50, Math.max(kinds[i] === "text" ? 10 : 12, longest + 3));
    return { header: c.header, width, fmt: kinds[i] === "int" ? "#,##0" : kinds[i] === "dec" ? "#,##0.00" : undefined, wrap: kinds[i] === "text" && longest + 3 > 50 };
  });
  const top = x.letterhead(ws, cols.length, docTitle, coversLine(end?.count ?? rows.length, ctx));
  const first = x.tableHead(ws, top, cols);
  rows.forEach((r, i) =>
    x.bodyRow(
      ws,
      first + i,
      cols,
      columns.map((c, j) => (kinds[j] === "text" ? cellText(r[c.key]) : ((r[c.key] as number | null | undefined) ?? null))),
      i % 2 === 1,
    ),
  );
  const total = rows.length ? end?.total : undefined;
  if (total)
    x.totalRow(
      ws,
      first + rows.length,
      cols,
      columns.map((c, j) => (kinds[j] === "text" ? cellText(total[c.key]) : ((total[c.key] as number | null | undefined) ?? null))),
    );
  if (rows.length) ws.autoFilter = { from: { row: first - 1, column: 1 }, to: { row: first - 1 + rows.length, column: cols.length } };
  x.finish(ws, top, first, 0, cols.length > 6);
  await x.save(filename);
}

// ---------------------------------------------------------------------------------------------
// PDF: the same look as Excel. Letterhead with logo and company details, the green title band,
// what it covers and who printed it, the table in our colours, a quiet footer on every page.
// ---------------------------------------------------------------------------------------------
type RGB = [number, number, number];
export const BRAND = {
  primary: [15, 92, 77] as RGB,
  dark: [15, 61, 52] as RGB,
  text: [23, 33, 30] as RGB,
  muted: [85, 98, 94] as RGB,
  soft: [247, 246, 242] as RGB,
  tint: [227, 239, 236] as RGB,
  line: [221, 220, 212] as RGB,
  white: [255, 255, 255] as RGB,
};

const logoCache = new Map<string, Promise<{ data: string; w: number; h: number } | null>>();

/** Fetch the company logo once per session as a PNG data URL with its size. */
export function loadLogo(url: string | null | undefined) {
  if (!url) return Promise.resolve(null);
  if (!logoCache.has(url)) {
    logoCache.set(
      url,
      (async () => {
        try {
          const res = await fetch(url, { credentials: "same-origin" });
          if (!res.ok) return null;
          const blob = await res.blob();
          const objectUrl = URL.createObjectURL(blob);
          try {
            const img = await new Promise<HTMLImageElement>((resolve, reject) => {
              const i = new Image();
              i.onload = () => resolve(i);
              i.onerror = reject;
              i.src = objectUrl;
            });
            const canvas = document.createElement("canvas");
            canvas.width = img.naturalWidth || 200;
            canvas.height = img.naturalHeight || 200;
            canvas.getContext("2d")!.drawImage(img, 0, 0, canvas.width, canvas.height);
            return { data: canvas.toDataURL("image/png"), w: canvas.width, h: canvas.height };
          } finally {
            URL.revokeObjectURL(objectUrl);
          }
        } catch {
          return null;
        }
      })(),
    );
  }
  return logoCache.get(url)!;
}

export type Pdf = InstanceType<(typeof import("jspdf"))["jsPDF"]>;
export type PdfLogo = { data: string; w: number; h: number } | null;
export const PDF_M = 32;

/** Open a PDF with jsPDF, autoTable and the company logo loaded. */
export async function openPdf(landscape: boolean, ctx?: DocContext) {
  const [{ jsPDF }, autoTableMod, logo] = await Promise.all([import("jspdf"), import("jspdf-autotable"), loadLogo(ctx?.brand?.logoUrl)]);
  const doc = new jsPDF({ orientation: landscape ? "landscape" : "portrait", unit: "pt", format: "a4" });
  return { doc, autoTable: autoTableMod.default, logo };
}

/** First-page letterhead, as in Excel; returns where content starts. */
export function pdfLetterhead(doc: Pdf, logo: PdfLogo, docTitle: string, covers: string, printedAt: string, ctx?: DocContext) {
  const W = doc.internal.pageSize.getWidth();
  const M = PDF_M;
  const brand = ctx?.brand ?? null;
  doc.setFillColor(...BRAND.dark);
  doc.rect(0, 0, W, 6, "F");

  let x = M;
  const top = 20;
  if (logo) {
    const scale = Math.min(110 / logo.w, 44 / logo.h);
    doc.addImage(logo.data, "PNG", M, top, logo.w * scale, logo.h * scale);
    x = M + logo.w * scale + 12;
  }
  doc.setTextColor(...BRAND.dark);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(16);
  doc.text(brand?.name ?? SYSTEM_NAME, x, top + 15);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.setTextColor(...BRAND.muted);
  brandLines(brand).forEach((line, i) => doc.text(line, x, top + 28 + i * 10.5));

  let y = top + 54;
  const band = (h: number, bg: RGB, draw: () => void) => {
    doc.setFillColor(...bg);
    doc.rect(M, y, W - 2 * M, h, "F");
    draw();
    y += h;
  };
  band(24, BRAND.primary, () => {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(13);
    doc.setTextColor(...BRAND.white);
    doc.text(docTitle, M + 10, y + 16);
  });
  band(18, BRAND.tint, () => {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8.5);
    doc.setTextColor(...BRAND.dark);
    doc.text(covers, M + 10, y + 12, { maxWidth: W - 2 * M - 20 });
  });
  band(15, BRAND.soft, () => {
    doc.setFont("helvetica", "italic");
    doc.setFontSize(7.5);
    doc.setTextColor(...BRAND.muted);
    doc.text(`${ctx?.printedBy ? `Printed by ${ctx.printedBy} on ` : "Generated on "}${printedAt}   ·   Generated by ${SYSTEM_NAME}`, M + 10, y + 10);
  });
  return y + 12;
}

/** Compact header on continuation pages; content starts at 48. */
export function pdfPageHeader(doc: Pdf, docTitle: string, ctx?: DocContext) {
  const W = doc.internal.pageSize.getWidth();
  const M = PDF_M;
  doc.setFillColor(...BRAND.dark);
  doc.rect(0, 0, W, 4, "F");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9);
  doc.setTextColor(...BRAND.dark);
  doc.text(ctx?.brand?.name ?? SYSTEM_NAME, M, 26);
  doc.setFont("helvetica", "normal");
  doc.setTextColor(...BRAND.muted);
  doc.text(docTitle, W - M, 26, { align: "right" });
  doc.setDrawColor(...BRAND.primary);
  doc.setLineWidth(0.8);
  doc.line(M, 33, W - M, 33);
}
export const PDF_CONT_TOP = 46;

/** Footer on every page (needs the final page count). */
export function pdfFooters(doc: Pdf, printedAt: string, ctx?: DocContext) {
  const W = doc.internal.pageSize.getWidth();
  const H = doc.internal.pageSize.getHeight();
  const M = PDF_M;
  const pages = doc.getNumberOfPages();
  for (let p = 1; p <= pages; p++) {
    doc.setPage(p);
    doc.setDrawColor(...BRAND.line);
    doc.setLineWidth(0.5);
    doc.line(M, H - 28, W - M, H - 28);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7);
    doc.setTextColor(...BRAND.muted);
    const who = ctx?.printedBy ? `Printed by ${ctx.printedBy} on ${printedAt}` : `Generated on ${printedAt}`;
    doc.text(`${who}  |  Generated by ${SYSTEM_NAME}`, M, H - 16);
    doc.text(`Page ${p} of ${pages}`, W - M, H - 16, { align: "right" });
  }
}

/** Table look shared by every PDF: green headings, alternating rows, thin lines. */
export const tableStyles = {
  theme: "grid" as const,
  styles: { font: "helvetica", fontSize: 8, cellPadding: { top: 4.5, right: 5, bottom: 4.5, left: 5 }, textColor: BRAND.text, lineColor: BRAND.line, lineWidth: 0.4, overflow: "linebreak" as const, valign: "middle" as const },
  headStyles: { fillColor: BRAND.primary, textColor: BRAND.white, fontStyle: "bold" as const, lineColor: BRAND.white, halign: "center" as const },
  footStyles: { fillColor: BRAND.tint, textColor: BRAND.dark, fontStyle: "bold" as const, lineColor: BRAND.line },
  alternateRowStyles: { fillColor: BRAND.soft },
};

export async function exportPdf(columns: ExportColumn[], rows: ExportRow[], filename: string, title?: string, ctx?: DocContext, end?: ExportEnd) {
  const landscape = columns.length > 6;
  const { doc, autoTable, logo } = await openPdf(landscape, ctx);
  const docTitle = title ?? filename;
  const printedAt = stamp();
  const startY = pdfLetterhead(doc, logo, docTitle, coversLine(end?.count ?? rows.length, ctx), printedAt, ctx);
  const kinds = columnKinds(columns, rows);
  const fmt = (v: unknown, k: (typeof kinds)[number]) =>
    k === "text" || typeof v !== "number" ? cellText(v) : v.toLocaleString("en-US", { minimumFractionDigits: k === "dec" ? 2 : 0, maximumFractionDigits: k === "dec" ? 2 : 0 });

  autoTable(doc, {
    startY,
    head: [columns.map((c) => c.header)],
    body: rows.length ? rows.map((r) => columns.map((c, i) => fmt(r[c.key], kinds[i]!))) : [[{ content: "No records", colSpan: Math.max(1, columns.length), styles: { halign: "center", textColor: BRAND.muted, fontStyle: "italic" } }]],
    ...(end?.total && rows.length ? { foot: [columns.map((c, i) => ({ content: fmt(end.total![c.key], kinds[i]!), styles: { halign: kinds[i] === "text" ? ("left" as const) : ("right" as const) } }))], showFoot: "lastPage" as const } : {}),
    ...tableStyles,
    styles: { ...tableStyles.styles, fontSize: columns.length > 12 ? 6.5 : columns.length > 8 ? 7.2 : 8 },
    columnStyles: Object.fromEntries(kinds.map((k, i) => [i, k === "text" ? {} : { halign: "right" as const }])),
    margin: { left: PDF_M, right: PDF_M, top: PDF_CONT_TOP, bottom: 40 },
    didDrawPage: (data) => {
      if (data.pageNumber > 1) pdfPageHeader(doc, docTitle, ctx);
    },
  });

  pdfFooters(doc, printedAt, ctx);
  doc.save(`${safeName(filename)}.pdf`);
}
