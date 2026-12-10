import { SHEET_COLUMNS, sheetCell, type MonthSheet, type SheetLine } from "@/lib/fleet-cost-sheet";
import { cn } from "@/lib/utils";
import { t } from "@/i18n";

const num = (kind: string) => kind !== "text";
/** Data rows leave empty what is zero (as the workbook does); the Total row shows every figure. */
const shown = (kind: string, v: string | number | null, isTotal: boolean) => (!isTotal && num(kind) && v === 0 ? "" : sheetCell(kind, v));

function Row({ line, isTotal = false }: { line: SheetLine; isTotal?: boolean }) {
  return (
    <tr className={cn("border-t", isTotal && "border-t-2 border-primary/40 bg-muted/60 font-semibold")}>
      {SHEET_COLUMNS.map((c) => (
        <td key={c.key} className={cn("px-2 py-1.5 whitespace-nowrap", num(c.kind) && "text-right tabular-nums", c.key === "total" && "font-semibold", c.key === "plate" && !isTotal && "font-medium")}>
          {shown(c.kind, line[c.key], isTotal)}
        </td>
      ))}
    </tr>
  );
}

/** One month of the fleet cost report, laid out like the workbook's monthly sheet. */
export function FleetCostMonth({ sheet }: { sheet: MonthSheet }) {
  return (
    <section className="page-card space-y-4 p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-base font-semibold text-primary">{t("expenses.reports.sheet.monthly_report")}</h3>
        <p className="text-sm">
          <span className="text-muted-foreground">{t("expenses.reports.sheet.month")}: </span>
          <span className="font-medium">{sheet.label}</span>
        </p>
      </div>
      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full min-w-[1200px] text-xs">
          <thead className="bg-muted/60 text-muted-foreground">
            <tr>
              {SHEET_COLUMNS.map((c) => (
                <th key={c.key} className="px-2 pt-1.5 text-center text-[10px] font-normal">
                  {c.code}
                </th>
              ))}
            </tr>
            <tr className="text-foreground">
              {SHEET_COLUMNS.map((c) => (
                <th key={c.key} className={cn("px-2 pb-1.5 align-bottom font-semibold", num(c.kind) ? "text-right" : "text-left")}>
                  <span className="block whitespace-nowrap">{c.head[0]}</span>
                  {c.head[1] ? <span className="block font-normal whitespace-nowrap text-muted-foreground">{c.head[1]}</span> : null}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {sheet.lines.map((l) => (
              <Row key={String(l.no)} line={l} />
            ))}
            <Row line={sheet.total} isTotal />
          </tbody>
        </table>
      </div>
      {sheet.crashes ? (
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full min-w-[560px] text-xs">
            <thead className="bg-muted/60">
              <tr>
                <th className="px-2 py-1.5 text-left font-semibold">{t("expenses.reports.sheet.crashes")}</th>
                <th className="px-2 py-1.5 text-right font-semibold">{t("expenses.reports.sheet.actual")}</th>
                <th className="px-2 py-1.5 text-right font-semibold">{t("expenses.reports.sheet.km_driven")}</th>
                <th className="px-2 py-1.5 text-right font-semibold">{t("expenses.reports.sheet.per_100k")}</th>
              </tr>
            </thead>
            <tbody>
              {sheet.crashes.map((c) => (
                <tr key={c.label} className="border-t">
                  <td className="px-2 py-1.5">{c.label}</td>
                  <td className="px-2 py-1.5 text-right tabular-nums">{c.actual}</td>
                  <td className="px-2 py-1.5 text-right tabular-nums">{sheetCell("km", c.km)}</td>
                  <td className="px-2 py-1.5 text-right tabular-nums">{c.per100k === null ? "" : sheetCell("rate", c.per100k)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  );
}
