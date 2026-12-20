"use client";

import type { Alignment, Borders, Cell, CellValue, Fill, Font, Workbook, Worksheet } from "exceljs";
import { sentenceCase } from "@/lib/sentence-case";
import { brandLines, SYSTEM_NAME } from "@/lib/branding";
import { download, loadLogo, safeName, stamp, type DocContext } from "@/lib/export";

/**
 * One look for every Excel file the app makes: the company letterhead, a green title band, the
 * table with its headings, alternating rows and a Total row, all in our colours. On screen only
 * the table headings stay fixed; the letterhead scrolls away to leave room for the records (it is
 * still printed on the first page).
 */

export const XC = {
  dark: "FF0F3D34",
  primary: "FF0F5C4D",
  tint: "FFE3EFEC",
  soft: "FFF7F6F2",
  line: "FFDDDCD4",
  ink: "FF17211E",
  muted: "FF55625E",
  white: "FFFFFFFF",
};
export const argb = (hex: string) => `FF${hex.replace("#", "").toUpperCase()}`;

export const fill = (c: string): Fill => ({ type: "pattern", pattern: "solid", fgColor: { argb: c } });
export const font = (o: Partial<Font> = {}): Partial<Font> => ({ name: "Calibri", size: 11, color: { argb: XC.ink }, ...o });
const thin = (c = XC.line) => ({ style: "thin" as const, color: { argb: c } });
export const box = (c = XC.line): Partial<Borders> => ({ top: thin(c), left: thin(c), bottom: thin(c), right: thin(c) });

/** Number formats. In body rows a zero shows empty, as in the fleet management workbook. */
export const NF = {
  int: '#,##0;-#,##0;""',
  intTotal: "#,##0",
  one: '#,##0.0;-#,##0.0;""',
  oneTotal: "#,##0.0",
  rate: '#,##0.00;-#,##0.00;""',
  num: "#,##0.##",
  /** A fraction shown as a percentage (0.95 is 95.0%). */
  pct: '0.0%;-0.0%;""',
  pctTotal: "0.0%",
};

export type XCol = { header: string; code?: string; width: number; fmt?: string; totalFmt?: string; align?: Alignment["horizontal"]; wrap?: boolean };
export type XGroup = { label: string; from: number; to: number };
export type XValue = CellValue | { formula: string; result?: number | string } | null;
export type Logo = { id: number; w: number; h: number } | null;

export const colLetter = (i: number) => {
  let s = "";
  let n = i;
  while (n > 0) {
    const m = (n - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
};
export const fx = (formula: string, result: number | string): XValue => ({ formula, result });

/** A workbook with the company logo loaded, ready for sheets. */
export class XBook {
  readonly wb: Workbook;
  readonly logo: Logo;
  readonly ctx?: DocContext;
  /** Per sheet: the first row of the table headings, so only those stay fixed on screen. */
  private readonly headTop = new Map<number, number>();

  private constructor(wb: Workbook, logo: Logo, ctx?: DocContext) {
    this.wb = wb;
    this.logo = logo;
    this.ctx = ctx;
  }

  static async open(title: string, ctx?: DocContext) {
    const [mod, logo] = await Promise.all([import("exceljs"), loadLogo(ctx?.brand?.logoUrl)]);
    const ExcelJS = ((mod as unknown as { default?: typeof mod }).default ?? mod) as typeof import("exceljs");
    const wb = new ExcelJS.Workbook();
    wb.creator = ctx?.printedBy ?? SYSTEM_NAME;
    wb.company = ctx?.brand?.name ?? SYSTEM_NAME;
    wb.title = title;
    wb.created = new Date();
    wb.calcProperties.fullCalcOnLoad = true;
    const id = logo ? wb.addImage({ base64: logo.data.split(",")[1]!, extension: "png" }) : null;
    return new XBook(wb, logo && id !== null ? { id, w: logo.w, h: logo.h } : null, ctx);
  }

  sheet(name: string, tabColor = XC.primary) {
    const clean = name.replace(/[\\/?*[\]:]/g, " ").slice(0, 31) || "Sheet";
    let n = clean;
    for (let i = 2; this.wb.getWorksheet(n); i++) n = `${clean.slice(0, 27)} (${i})`;
    return this.wb.addWorksheet(n, { properties: { tabColor: { argb: tabColor } } });
  }

  /** Company, details, the title band, what the sheet covers and who printed it. Returns the next free row. */
  letterhead(ws: Worksheet, width: number, title: string, covers: string): number {
    const last = colLetter(Math.max(width, 6));
    const brand = this.ctx?.brand ?? null;
    const lines = brandLines(brand);
    const start = this.logo ? (width >= 8 ? "C" : "B") : "A";

    ws.getRow(1).height = 26;
    ws.getRow(2).height = 14;
    ws.getRow(3).height = 14;
    ws.mergeCells(`${start}1:${last}1`);
    const name = ws.getCell(`${start}1`);
    name.value = brand?.name ?? SYSTEM_NAME;
    name.font = font({ size: 16, bold: true, color: { argb: XC.dark } });
    name.alignment = { vertical: "middle" };
    [lines[0] ?? "", lines.slice(1).join("  |  ")].forEach((t, i) => {
      ws.mergeCells(`${start}${i + 2}:${last}${i + 2}`);
      const c = ws.getCell(`${start}${i + 2}`);
      c.value = t;
      c.font = font({ size: 10, color: { argb: XC.muted } });
    });
    if (this.logo) {
      const ratio = this.logo.w / this.logo.h;
      const w = Math.min(start === "B" ? 70 : 120, ratio * 54);
      ws.addImage(this.logo.id, { tl: { col: 0.15, row: 0.15 }, ext: { width: w, height: w / ratio } });
    }

    ws.getRow(4).height = 6;
    const band = (row: number, value: string, f: Partial<Font>, bg: string, height: number) => {
      ws.mergeCells(`A${row}:${last}${row}`);
      const c = ws.getCell(`A${row}`);
      c.value = value;
      c.font = f;
      c.fill = fill(bg);
      c.alignment = { vertical: "middle", indent: 1 };
      ws.getRow(row).height = height;
    };
    band(5, title, font({ size: 15, bold: true, color: { argb: XC.white } }), XC.primary, 28);
    band(6, covers, font({ size: 11, bold: true, color: { argb: XC.dark } }), XC.tint, 19);
    band(7, `${this.ctx?.printedBy ? `Printed by ${this.ctx.printedBy} on ` : "Generated on "}${stamp()}   ·   Generated by ${SYSTEM_NAME}`, font({ size: 9, italic: true, color: { argb: XC.muted } }), XC.soft, 16);
    ws.getRow(8).height = 8;
    return 9;
  }

  /** Group band (optional), code row (optional) and headings. Returns the first data row. */
  tableHead(ws: Worksheet, row: number, cols: XCol[], groups: XGroup[] = [], withCodes = false): number {
    let r = row;
    if (groups.length) {
      for (const g of groups) {
        if (g.to > g.from) ws.mergeCells(r, g.from, r, g.to);
        const c = ws.getCell(r, g.from);
        c.value = g.label;
        c.font = font({ size: 10, bold: true, color: { argb: XC.white } });
        c.fill = fill(XC.dark);
        c.alignment = { horizontal: "center", vertical: "middle" };
        for (let i = g.from; i <= g.to; i++) ws.getCell(r, i).border = box(XC.white);
      }
      ws.getRow(r).height = 16;
      r++;
    }
    if (withCodes) {
      cols.forEach((col, i) => {
        const c = ws.getCell(r, i + 1);
        c.value = col.code ?? "";
        c.font = font({ size: 9, italic: true, color: { argb: XC.muted } });
        c.fill = fill(XC.tint);
        c.alignment = { horizontal: "center", vertical: "middle" };
        c.border = box(XC.white);
      });
      ws.getRow(r).height = 13;
      r++;
    }
    let lines = 1;
    cols.forEach((col, i) => {
      const c = ws.getCell(r, i + 1);
      c.value = sentenceCase(col.header); // table headings in sentence case everywhere
      c.font = font({ size: 10, bold: true, color: { argb: XC.white } });
      c.fill = fill(XC.primary);
      c.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
      c.border = box(XC.white);
      ws.getColumn(i + 1).width = col.width;
      lines = Math.max(lines, col.header.split("\n").length, Math.ceil(col.header.length / Math.max(4, col.width - 2)));
    });
    ws.getRow(r).height = Math.min(54, 9 + lines * 14);
    return r + 1;
  }

  /** One body row: alternating fill, borders, number formats. */
  bodyRow(ws: Worksheet, r: number, cols: XCol[], values: XValue[], zebra: boolean) {
    values.forEach((v, i) => {
      const c = ws.getCell(r, i + 1);
      put(c, v);
      const col = cols[i]!;
      c.font = font();
      c.border = box();
      if (zebra) c.fill = fill(XC.soft);
      if (col.fmt) c.numFmt = col.fmt;
      c.alignment = { horizontal: col.align ?? (col.fmt ? "right" : "left"), vertical: col.wrap ? "top" : "middle", wrapText: col.wrap };
    });
    if (!cols.some((c) => c.wrap)) ws.getRow(r).height = 17;
  }

  /** The Total row: bold, tinted, a strong rule above and a double rule below. */
  totalRow(ws: Worksheet, r: number, cols: XCol[], values: XValue[]) {
    values.forEach((v, i) => {
      const c = ws.getCell(r, i + 1);
      put(c, v);
      const col = cols[i]!;
      c.font = font({ bold: true, color: { argb: XC.dark } });
      c.fill = fill(XC.tint);
      c.border = { top: { style: "medium", color: { argb: XC.primary } }, bottom: { style: "double", color: { argb: XC.primary } }, left: thin(), right: thin() };
      const fmt = col.totalFmt ?? col.fmt;
      if (fmt) c.numFmt = fmt;
      c.alignment = { horizontal: col.align ?? (col.fmt ? "right" : "left"), vertical: "middle" };
    });
    ws.getRow(r).height = 19;
  }

  /**
   * Only the table headings (headTop up to the row before firstData) stay fixed on screen, with
   * freezeCols columns on the left; the letterhead above scrolls away. Printing repeats the
   * headings on every page, landscape, fitted to the page width, with page numbers.
   */
  finish(ws: Worksheet, headTop: number, firstData: number, freezeCols = 0, landscape = true, freeze = true) {
    const rows = firstData - headTop;
    if (freeze) {
      ws.views = [{ state: "frozen", xSplit: freezeCols, ySplit: rows, topLeftCell: `${colLetter(freezeCols + 1)}${firstData}`, activeCell: `${colLetter(freezeCols + 1)}${firstData}`, showGridLines: false }];
      this.headTop.set(ws.id, headTop);
    } else ws.views = [{ showGridLines: false }];
    ws.pageSetup = {
      orientation: landscape ? "landscape" : "portrait",
      paperSize: 9,
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      printTitlesRow: `${headTop}:${firstData - 1}`,
      margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.6, header: 0.2, footer: 0.3 },
    };
    ws.headerFooter = { oddFooter: `&L&8&K55625EGenerated by ${SYSTEM_NAME}&R&8&K55625EPage &P of &N` };
  }

  /** Write the file and download it. */
  async save(filename: string) {
    const buf = await this.wb.xlsx.writeBuffer();
    const out = await this.fixFrozenHeads(buf as ArrayBuffer);
    download(new Blob([out], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), `${safeName(filename)}.xlsx`);
  }

  /**
   * exceljs always freezes from row 1. Excel can freeze rows further down (as when you scroll and
   * then freeze panes): the sheet view starts at the headings and the rows above stay out of the
   * way. Add that start row to each sheet view.
   */
  private async fixFrozenHeads(buf: ArrayBuffer): Promise<ArrayBuffer> {
    if (![...this.headTop.values()].some((r) => r > 1)) return buf;
    const JSZip = (await import("jszip")).default;
    const zip = await JSZip.loadAsync(buf);
    for (const [id, top] of this.headTop) {
      const path = `xl/worksheets/sheet${id}.xml`;
      const file = zip.file(path);
      if (!file || top <= 1) continue;
      const xml = await file.async("string");
      zip.file(path, xml.replace(/<sheetView(\s[^>]*)>/, (tag, attrs: string) => (attrs.includes("topLeftCell") ? tag : `<sheetView topLeftCell="A${top}"${attrs}>`)));
    }
    return zip.generateAsync({ type: "arraybuffer", compression: "DEFLATE" });
  }
}

export function put(c: Cell, v: XValue) {
  if (v === null || v === undefined || v === "") return;
  c.value = v as CellValue;
}

/** A small note line under a table. */
export function note(ws: Worksheet, row: number, text: string) {
  const c = ws.getCell(row, 1);
  c.value = text;
  c.font = font({ size: 9, italic: true, color: { argb: XC.muted } });
}
