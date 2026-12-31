import { PageHeader } from "@/components/shell/page-header";
import { HeaderDates } from "@/components/shell/header-tools";
import { requirePermission } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { getModule } from "@/modules/registry";
import { ModuleTable } from "./module-table";
import { ListExtra } from "@/modules/extras";
import { loadDocs } from "@/lib/data/docs";
import { rangeFromParams } from "@/lib/date-range";
import { t } from "@/i18n";

export async function ModuleListPage({ moduleKey, searchParams, embedded = false }: { moduleKey: string; searchParams?: Record<string, string | string[] | undefined>; /** Inside a tab: no page header (the page has one). */ embedded?: boolean }) {
  const def = getModule(moduleKey);
  await requirePermission(def.resource, "view");
  const supabase = await createClient();

  let query = supabase.from(def.table).select(def.list.select).is("deleted_at", null);
  for (const [k, v] of Object.entries(def.list.eq ?? {})) query = query.eq(k, v);
  for (const [k, v] of Object.entries(def.list.in ?? {})) query = query.in(k, v);
  // Pages with the dates in the top bar: only the records of those dates come from the database (the
  // table used to get up to 1,000 records and filter them in the browser). Same column as the table's
  // filter: the first date column. Lists of one row per person keep every record (their counts).
  if (def.landOn && (!def.list.latestPer || def.list.latestInRange)) {
    const range = rangeFromParams(searchParams ?? {}, { defaultMonth: def.landOn === "month", defaultDay: def.landOn === "day" });
    const col = def.list.dateKey ? { key: def.list.dateKey, type: "date" } : def.list.columns.find((c) => c.type === "date" || c.type === "datetime" || c.type === "reminder_date");
    if (range && col && /^[a-z_][a-z0-9_]*$/.test(col.key)) {
      if (col.type === "datetime") {
        const next = new Date(`${range.to}T00:00:00Z`);
        next.setUTCDate(next.getUTCDate() + 1);
        query = query.gte(col.key, range.from).lt(col.key, next.toISOString().slice(0, 10));
      } else {
        query = query.gte(col.key, range.from).lte(col.key, range.to);
      }
    }
  }
  if (def.list.orderBy) query = query.order(def.list.orderBy.column, { ascending: def.list.orderBy.ascending ?? true });
  if (def.list.thenBy) query = query.order(def.list.thenBy.column, { ascending: def.list.thenBy.ascending ?? true });
  query = query.limit(1000);
  const { data, error } = await query;

  let rows = ((data ?? []) as unknown as Array<Record<string, unknown> & { id: string }>).map((r) => (def.list.derive ? { ...r, ...def.list.derive(r) } : r));
  // One row per person (the newest; the list is ordered newest first), with how many they have.
  if (def.list.latestPer) {
    const key = def.list.latestPer;
    const counts = new Map<string, number>();
    const merged = new Map<string, Record<string, unknown[]>>();
    const sums = new Map<string, Record<string, number>>();
    for (const r of rows) {
      const k = String(r[key] ?? "") || r.id;
      counts.set(k, (counts.get(k) ?? 0) + 1);
      if (def.list.latestSum) {
        const sum = sums.get(k) ?? {};
        for (const f of def.list.latestSum) sum[`${f}_total`] = (sum[`${f}_total`] ?? 0) + (Number(r[f]) || 0);
        sums.set(k, sum);
      }
      for (const f of def.list.latestMerge ?? []) {
        const m = merged.get(k) ?? {};
        const list = m[f] ?? [];
        for (const v of Array.isArray(r[f]) ? (r[f] as unknown[]) : []) if (!list.includes(v)) list.push(v);
        m[f] = list;
        merged.set(k, m);
      }
    }
    const prefer = def.list.latestPrefer;
    const isPreferred = (r: Record<string, unknown>) => !!prefer && prefer.values.includes(String(r[prefer.column] ?? ""));
    // Preferred rows first (keeping newest first within each group), then one row per person.
    const ordered = prefer ? [...rows.filter(isPreferred), ...rows.filter((r) => !isPreferred(r))] : rows;
    const seen = new Set<string>();
    rows = ordered
      .filter((r) => {
        const k = String(r[key] ?? "") || r.id;
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      })
      .map((r) => {
        const k = String(r[key] ?? "") || r.id;
        return { ...r, ...(merged.get(k) ?? {}), ...(sums.get(k) ?? {}), records_count: counts.get(k) ?? 1 };
      });
  }
  // A list shown as lines: without deleted items, one per value of uniqueBy, in order, with their documents.
  const lines = def.list.lines;
  if (lines) {
    const desc = lines.descending ? -1 : 1;
    for (const r of rows) {
      const all = (Array.isArray(r[lines.field]) ? (r[lines.field] as Record<string, unknown>[]) : []).filter((x) => !x.deleted_at);
      all.sort((a, b) => desc * String(a[lines.sortBy] ?? "").localeCompare(String(b[lines.sortBy] ?? "")));
      const seen = new Set<string>();
      if (lines.docs) r[`${lines.field}__all`] = all;
      r[lines.field] = lines.uniqueBy
        ? all.filter((x) => {
            const k = String(x[lines.uniqueBy!] ?? "");
            if (seen.has(k)) return false;
            seen.add(k);
            return true;
          })
        : all;
    }
    if (lines.docs) {
      // Each line gets its own documents only (matched by label), never every file of the record.
      // A record with a single line gives that line all of its files.
      const cfg = lines.docs;
      const items = rows.flatMap((r) => r[lines.field] as Record<string, unknown>[]);
      const docs = await loadDocs(cfg.table, [...new Set(items.map((x) => String(x[cfg.parentKey] ?? "")).filter(Boolean))]);
      const linesOf = new Map<string, number>();
      for (const r of rows) {
        const all = (Array.isArray(r[`${lines.field}__all`]) ? (r[`${lines.field}__all`] as Record<string, unknown>[]) : []);
        for (const x of all) {
          const p = String(x[cfg.parentKey] ?? "");
          linesOf.set(p, (linesOf.get(p) ?? 0) + 1);
        }
        delete r[`${lines.field}__all`];
      }
      const norm = (v: unknown) => String(v ?? "").trim().toLowerCase();
      for (const x of items) {
        const parent = String(x[cfg.parentKey] ?? "");
        const of = docs.get(parent) ?? [];
        const label = cfg.label?.(x);
        x._docs = !label || (linesOf.get(parent) ?? 0) <= 1 ? of : of.filter((d) => norm(d.label) === norm(label));
      }
    }
  }
  const docsCol = def.list.columns.find((c) => c.type === "docs");
  if (docsCol && rows.length) {
    const docs = await loadDocs(def.table, rows.map((r) => r.id));
    for (const r of rows) r[docsCol.key] = docs.get(r.id) ?? [];
  }

  return (
    <>
      {embedded ? null : (
        <PageHeader
          title={t(def.title)}
          description={t(def.description)}
        />
      )}
      {def.landOn ? <HeaderDates first={def.landOn} defaultMonth={def.landOn === "month"} defaultDay={def.landOn === "day"} /> : null}
      {def.listExtra ? <ListExtra name={def.listExtra} searchParams={searchParams} landOn={def.landOn} /> : null}
      {error ? <p className="rounded-lg bg-danger-bg p-3 text-sm text-danger">{error.message}</p> : null}
      <ModuleTable moduleKey={def.key} rows={rows} />
    </>
  );
}
