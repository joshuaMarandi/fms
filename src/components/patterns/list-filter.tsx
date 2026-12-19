"use client";

import * as React from "react";
import { Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { t } from "@/i18n";

/**
 * A search box and a year choice for small lists that are not full data tables (a driver's licences,
 * a vehicle's inspections...). Shown once the list has more than a few rows.
 */
export function useListFilter<R>(rows: R[], text: (r: R) => string, date?: (r: R) => string | null | undefined, minRows = 5) {
  const [q, setQ] = React.useState("");
  const [year, setYear] = React.useState("all");
  const years = React.useMemo(
    () => (date ? [...new Set(rows.map((r) => (date(r) ?? "").slice(0, 4)).filter((y) => /^\d{4}$/.test(y)))].sort().reverse() : []),
    [rows, date],
  );
  const needle = q.trim().toLowerCase();
  const shown = rows.filter((r) => (!needle || text(r).toLowerCase().includes(needle)) && (year === "all" || (date?.(r) ?? "").startsWith(year)));
  const active = !!needle || year !== "all";
  const bar =
    rows.length > minRows ? (
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="relative min-w-48 flex-1 sm:max-w-xs">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("common.search")} aria-label={t("common.search")} className="h-9 pl-9" />
        </div>
        {years.length > 1 ? (
          <Select value={year} onValueChange={setYear}>
            <SelectTrigger className="h-9 w-32" aria-label={t("list_filter.year")}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t("list_filter.all_years")}</SelectItem>
              {years.map((y) => (
                <SelectItem key={y} value={y}>
                  {y}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : null}
        {active ? (
          <Button variant="ghost" size="sm" onClick={() => { setQ(""); setYear("all"); }}>
            <X /> {t("common.clear_filters")}
          </Button>
        ) : null}
        <span className="ml-auto text-xs text-muted-foreground">{t("common.results", { count: shown.length })}</span>
      </div>
    ) : null;
  return { shown, bar };
}
