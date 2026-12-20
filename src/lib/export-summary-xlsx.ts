"use client";

import type { Worksheet } from "exceljs";
import type { Summary } from "@/lib/export";
import { box, colLetter, fill, font, fx, note, put, XC, type XBook, type XCol, type XValue } from "@/lib/xlsx-design";

/** Where the records are: the sheet and its first and last data rows. */
export type RecordsRef = { sheet: string; first: number; last: number };

const quote = (sheet: string) => `'${sheet.replace(/'/g, "''")}'`;
const fmtOf = (kind: string) => (kind === "dec" ? "#,##0.00" : "#,##0");

/**
 * The Summary sheet of an Excel export: the key figures, then one row per item (for example per
 * vehicle) with its records added up. Every figure is a formula on the records sheet (SUMIFS,
 * COUNTIFS, MINIFS, MAXIFS), so clicking a cell shows how it was reached.
 */
export function summarySheet(x: XBook, ws: Worksheet, s: Summary, rec: RecordsRef, title: string, covers: string) {
  const range = (index: number, abs = true) => {
    const L = colLetter(index + 1);
    return abs ? `${quote(rec.sheet)}!$${L}$${rec.first}:$${L}$${rec.last}` : `${quote(rec.sheet)}!${L}${rec.first}:${L}${rec.last}`;
  };
  const cols: XCol[] = [
    { header: s.by ? s.by.col.header : "", width: 22 },
    { header: "Records", width: 10, fmt: "#,##0", totalFmt: "#,##0" },
    ...s.cols.map((c) => ({ header: `${c.col.header}${c.agg === "min" ? "\n(first)" : c.agg === "max" ? "\n(last)" : ""}`, width: Math.max(13, Math.min(22, c.col.header.length + 3)), fmt: fmtOf(c.kind), totalFmt: fmtOf(c.kind) })),
  ];
  const width = Math.max(cols.length, s.cards.length * 2);
  const top = x.letterhead(ws, width, `${title} · Summary`, covers);

  // Key figures: a label over a value, two columns each.
  const cardLabel = top;
  const cardValue = top + 1;
  const tableTop = top + 3;
  const firstRow = tableTop + 1;
  const lastRow = firstRow + s.groups.length - 1;
  const totalRow = lastRow + 1;
  s.cards.forEach((c, i) => {
    const col = i * 2 + 1;
    ws.mergeCells(cardLabel, col, cardLabel, col + 1);
    ws.mergeCells(cardValue, col, cardValue, col + 1);
    const l = ws.getCell(cardLabel, col);
    l.value = c.label.toUpperCase();
    l.font = font({ size: 9, bold: true, color: { argb: XC.muted } });
    l.fill = fill(XC.tint);
    l.alignment = { vertical: "middle", horizontal: "left", wrapText: true, indent: 1 };
    const v = ws.getCell(cardValue, col);
    const value: XValue =
      c.kind === "count"
        ? fx(`ROWS(${range(0, false)})`, s.count)
        : c.kind === "groups"
          ? fx(`COUNTA(A${firstRow}:A${lastRow})`, s.groups.length)
          : c.kind === "rate"
            ? fx(`IF(${colLetter(3 + c.den!)}${totalRow}>0,${colLetter(3 + c.num!)}${totalRow}*${c.times}/${colLetter(3 + c.den!)}${totalRow},"")`, Number(c.value.replace(/,/g, "")) || "")
            : fx(`${colLetter(3 + c.col!)}${totalRow}`, s.totals[c.col!] ?? 0);
    put(v, value);
    v.numFmt = c.kind === "total" ? fmtOf(s.cols[c.col!]!.kind) : c.kind === "rate" ? "#,##0.00" : "#,##0";
    v.font = font({ size: 16, bold: true, color: { argb: XC.dark } });
    v.fill = fill(XC.soft);
    v.alignment = { vertical: "middle", horizontal: "left", indent: 1 };
    for (let j = col; j <= col + 1; j++) {
      ws.getCell(cardLabel, j).border = box(XC.white);
      ws.getCell(cardValue, j).border = box(XC.white);
    }
  });
  ws.getRow(cardLabel).height = 24;
  ws.getRow(cardValue).height = 26;

  // One row per item: COUNTIFS / SUMIFS / MINIFS / MAXIFS on the records.
  const first = x.tableHead(ws, tableTop, cols);
  const byRange = s.by ? range(s.by.index) : null;
  s.groups.forEach((g, i) => {
    const r = first + i;
    const crit = `$A${r}`;
    const values: XValue[] = [
      g.label,
      byRange ? fx(`COUNTIFS(${byRange},${crit})`, g.count) : fx(`ROWS(${range(0)})`, g.count),
      ...s.cols.map((c, j) => {
        const result = g.values[j] ?? "";
        const src = range(c.index);
        if (!byRange) return fx(c.agg === "sum" ? `SUM(${src})` : c.agg === "min" ? `MIN(${src})` : `MAX(${src})`, result);
        return fx(c.agg === "sum" ? `SUMIFS(${src},${byRange},${crit})` : c.agg === "min" ? `MINIFS(${src},${byRange},${crit})` : `MAXIFS(${src},${byRange},${crit})`, result);
      }),
    ];
    x.bodyRow(ws, r, cols, values, i % 2 === 1);
  });
  const last = first + s.groups.length - 1;
  const L = (i: number) => colLetter(i + 1);
  x.totalRow(ws, last + 1, cols, [
    "Total",
    fx(`SUM(B${first}:B${last})`, s.count),
    ...s.cols.map((c, j) => fx(`${c.agg === "sum" ? "SUM" : c.agg === "min" ? "MIN" : "MAX"}(${L(j + 2)}${first}:${L(j + 2)}${last})`, s.totals[j] ?? "")),
  ]);
  note(ws, last + 3, `Every figure is worked out from the sheet ${rec.sheet}: click a cell to see its formula.`);
  // Opens at the top, with the key figures in view.
  x.finish(ws, tableTop, first, 1, cols.length > 6, false);
}
