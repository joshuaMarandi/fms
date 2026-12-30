"use client";

import * as React from "react";
import { Check, Pencil, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AttachmentsBox } from "./attachments-box";
import { RowDocs, type RowDocsUpload } from "./row-docs";
import type { DocRef } from "./doc-button";
import { useFileFallback } from "./file-fallback";
import type { SignatureValue } from "./signature-field";
import { StatusSeal, sealFor } from "./status-seal";
import { PendingStamp, type PendingStep } from "./pending-stamp";
import { conditionMet, fileLabels, type Field, type FormComputeContext, type FormSchema, type FormSection, type ItemsField } from "@/lib/forms/schema";
import { cn, formatDate, formatNumber, formatTzs } from "@/lib/utils";
import { hasKey, t } from "@/i18n";

type Values = Record<string, unknown>;

const tl = (key?: string) => (key ? (hasKey(key) ? t(key) : key) : "");
const empty = (v: unknown) => v === null || v === undefined || v === "" || (Array.isArray(v) && v.length === 0);

/** "Mobilization inspection: date of inspection" reads as "Date of inspection" under its section title. */
export function shortLabel(key: string) {
  const full = tl(key);
  const i = full.indexOf(": ");
  const s = i > 0 ? full.slice(i + 2) : full;
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Option label, preferring a short wording when one exists (key + ".short"). */
function optionLabel(label: string) {
  return hasKey(`${label}.short`) ? t(`${label}.short`) : tl(label);
}

function formatAuto(v: unknown, format?: string, digits?: number) {
  switch (format) {
    case "tzs":
      return formatTzs(v as number);
    case "number":
      return formatNumber(v as number, digits ?? 1);
    case "km":
      return `${formatNumber(v as number, digits ?? 0)} km`;
    case "litres":
      return `${formatNumber(v as number, digits ?? 1)} L`;
    case "hours":
      return `${formatNumber(v as number, digits ?? 2)} h`;
    case "date":
      return formatDate(v as string);
    default:
      return String(v);
  }
}

/** An option and its explanation under it (for example a crash category and what it covers). */
function withHint(label: React.ReactNode, hint?: string): React.ReactNode {
  if (!hint) return label;
  return (
    <span className="block">
      <span className="block">{label}</span>
      <span className="block text-xs font-normal text-muted-foreground">{optionLabel(hint)}</span>
    </span>
  );
}

/** The value of one field as text (or a small element); null when there is nothing to show. */
export function display(f: Field, v: unknown, values: Values, ctx: FormComputeContext): React.ReactNode | null {
  if (f.control === "auto") {
    const computed = f.compute ? f.compute(values, ctx) : v;
    return empty(computed) ? null : formatAuto(computed, f.format, f.digits);
  }
  if (empty(v)) return null;
  switch (f.control) {
    case "number": {
      const n = Number(v);
      const text = formatNumber(n, f.integer ? 0 : Number.isInteger(n) ? 0 : 2);
      return f.unit ? `${text} ${f.unit}` : text;
    }
    case "date":
      return formatDate(v as string);
    case "datetime":
      return formatDate(v as string, true);
    case "time":
      return String(v).slice(0, 5);
    case "year":
      return String(v);
    case "select": {
      const opts = (f.optionsBy ? f.optionsBy(values) : f.options) ?? (f.source ? (ctx.options[f.source] ?? []) : []);
      const o = opts.find((x) => String(x.value) === String(v));
      return o ? withHint(optionLabel(o.label), o.hint) : String(v);
    }
    case "radio": {
      const o = f.options.find((x) => String(x.value) === String(v));
      return o ? withHint(optionLabel(o.label), o.hint) : String(v);
    }
    case "checkbox":
    case "switch":
      return v ? (
        <span className="inline-flex items-center gap-1 text-success">
          <Check className="size-4" aria-hidden="true" /> {t("common.yes")}
        </span>
      ) : (
        <span className="inline-flex items-center gap-1 text-muted-foreground">
          <X className="size-4" aria-hidden="true" /> {t("common.no")}
        </span>
      );
    case "checkbox_group": {
      const arr = Array.isArray(v) ? (v as string[]) : [];
      return (
        <span className="flex flex-wrap gap-1">
          {arr.map((x) => (
            <span key={x} className="status-chip status-chip-neutral">
              {optionLabel((f.source ? (ctx.options[f.source] ?? []) : f.options).find((o) => o.value === x)?.label ?? x)}
            </span>
          ))}
        </span>
      );
    }
    case "signature": {
      const s = v as SignatureValue;
      return (
        <span className="inline-flex flex-wrap items-center gap-2">
          {s.image ? (
            // eslint-disable-next-line @next/next/no-img-element -- a drawn signature is a data URL
            <img src={s.image} alt="" className="h-10 rounded border bg-white" />
          ) : <Check className="size-4 text-success" aria-hidden="true" />}
          <span>{t("view.signed_by", { name: s.name, date: formatDate(s.signed_at, true) })}</span>
        </span>
      );
    }
    default:
      return String(v);
  }
}

const WIDE = new Set(["textarea", "rows", "file", "signature", "checkbox_group"]);

function FieldItem({ f, values, ctx, recordId, schema }: { f: Field; values: Values; ctx: FormComputeContext; recordId: string | null; schema: FormSchema }) {
  const fallback = useFileFallback(f.name);
  if (f.control === "hidden" || !conditionMet(f.showWhen, values)) return null;
  if (f.control === "file") {
    if (!recordId) return null;
    return (
      <div className="sm:col-span-2 lg:col-span-3">
        <dt className="mb-1 text-xs font-medium text-muted-foreground">{shortLabel(f.label)}</dt>
        <dd>
          <AttachmentsBox table={schema.table} rowId={recordId} resource={schema.resource} bucket={f.bucket} labels={f.labels || f.labelsFrom ? fileLabels(f, ctx.options).map(tl) : undefined} multiple={f.multiple} sensitive={f.sensitive} readOnly attachMissing fallback={fallback} />
        </dd>
      </div>
    );
  }
  if (f.control === "rows") return <RowsView f={f} values={values} ctx={ctx} />;
  const shown = display(f, values[f.name], values, ctx);
  if (shown === null) return null;
  return (
    <div className={cn("min-w-0", WIDE.has(f.control) && "sm:col-span-2 lg:col-span-3")}>
      <dt className="text-xs font-medium text-muted-foreground">{shortLabel(f.labelBy?.(values) ?? f.label)}</dt>
      <dd className={cn("mt-0.5 text-sm font-medium break-words", f.control === "textarea" && "font-normal whitespace-pre-line")}>{shown}</dd>
    </div>
  );
}

/** Column alignment: money to the right, short numbers centred, text to the left. */
export const isMoney = (s: Field) => ("format" in s && s.format === "tzs") || ("unit" in s && s.unit === "TZS");
export const alignOf = (s: Field) => (isMoney(s) ? "text-right" : s.control === "number" || (s.control === "auto" && "format" in s && s.format === "number") ? "text-center" : "");

const itemsOf = (r: Values, f: ItemsField) => (Array.isArray(r[f.name]) ? (r[f.name] as Values[]) : []);
const totalText = (v: unknown, format?: string) => (format === "tzs" ? formatTzs(v as number) : typeof v === "number" ? formatNumber(v, format === "number" ? 0 : 1) : String(v ?? ""));

/** Rows with their own list: each row once, its items one per line beside it, and the totals at the end. */
function RowsWithItems({ f, items, rows, values, ctx }: { f: Extract<Field, { control: "rows" }>; items: ItemsField; rows: Values[]; values: Values; ctx: FormComputeContext }) {
  const cols = f.fields.filter((s) => s.control !== "hidden" && s.control !== "file" && s.control !== "items" && !s.viewHidden);
  const right = (s: Field) => s.control === "number" || s.control === "auto";
  return (
    <div className="min-w-0 sm:col-span-2 lg:col-span-3">
      <dt className="mb-1.5 text-xs font-medium text-muted-foreground">
        {tl(f.label)} <span className="tabular-nums">({rows.length})</span>
      </dt>
      <dd className="overflow-x-auto rounded-lg border">
        <table className="w-full min-w-150 text-sm">
          <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
            <tr>
              <th scope="col" className="w-8 px-3 py-2 font-medium">#</th>
              {cols.map((c) => (
                <th key={c.name} scope="col" className="px-3 py-2 font-medium">
                  {shortLabel(c.label)}
                </th>
              ))}
              {items.fields.map((s) => (
                <th key={s.name} scope="col" className={cn("px-3 py-2 font-medium", right(s) && "text-right")}>
                  {tl(s.label)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => {
              const list = itemsOf(r, items);
              return (list.length ? list : [null]).map((item, j) => (
                <tr key={`${(r.id as string) ?? i}-${j}`} className={cn("align-top", j === 0 && i > 0 && "border-t")}>
                  {j === 0 ? (
                    <>
                      <td rowSpan={list.length || 1} className="px-3 py-2 text-muted-foreground tabular-nums">{i + 1}</td>
                      {cols.map((c) => (
                        <td key={c.name} rowSpan={list.length || 1} className="min-w-45 px-3 py-2 break-words">
                          {display(c, r[c.name], r, ctx) ?? <span className="text-muted-foreground">—</span>}
                        </td>
                      ))}
                    </>
                  ) : null}
                  {items.fields.map((s) => (
                    <td key={s.name} className={cn("px-3 py-2", j > 0 && "border-t border-dashed", right(s) && "text-right whitespace-nowrap tabular-nums")}>
                      {(item && display(s, item[s.name], item, ctx)) ?? <span className="text-muted-foreground">—</span>}
                    </td>
                  ))}
                </tr>
              ));
            })}
          </tbody>
          {f.totals?.length ? (
            <tfoot className="border-t bg-muted/30">
              {f.totals.map((tt) => (
                <tr key={tt.label} className={cn(tt.strong && "border-t font-bold")}>
                  <th scope="row" colSpan={cols.length + items.fields.length} className={cn("px-3 py-1.5 text-right", tt.strong ? "font-bold" : "font-normal text-muted-foreground")}>
                    {tl(tt.label)}
                  </th>
                  <td className={cn("px-3 py-1.5 text-right whitespace-nowrap tabular-nums", tt.strong ? "font-bold" : "font-medium")}>{totalText(tt.compute(rows, values), tt.format)}</td>
                </tr>
              ))}
            </tfoot>
          ) : null}
        </table>
      </dd>
    </div>
  );
}

function RowsView({ f, values, ctx }: { f: Extract<Field, { control: "rows" }>; values: Values; ctx: FormComputeContext }) {
  const rows = (Array.isArray(values[f.name]) ? (values[f.name] as Values[]) : []).filter((r) => r && !r.deleted_at);
  if (rows.length === 0) return null;
  // Rows that hold a list of their own (for example the spares used on each line of work).
  const items = f.fields.find((s): s is ItemsField => s.control === "items");
  if (items && rows.some((r) => itemsOf(r, items).length)) return <RowsWithItems f={f} items={items} rows={rows} values={values} ctx={ctx} />;
  // Only the columns that have a value in at least one row.
  const cols = f.fields.filter((s) => s.control !== "hidden" && s.control !== "file" && s.control !== "items" && !s.viewHidden && rows.some((r) => display(s, r[s.name], r, ctx) !== null));
  const moneyAt = cols.map(isMoney).lastIndexOf(true);
  return (
    <div className="min-w-0 sm:col-span-2 lg:col-span-3">
      <dt className="mb-1.5 text-xs font-medium text-muted-foreground">
        {tl(f.label)} <span className="tabular-nums">({rows.length})</span>
      </dt>
      <dd className="overflow-x-auto rounded-lg border">
        <table className="w-full min-w-120 text-sm">
          <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
            <tr>
              <th scope="col" className="w-8 px-3 py-2 font-medium">#</th>
              {cols.map((c) => (
                <th key={c.name} scope="col" className={cn("px-3 py-2 font-medium", alignOf(c))}>
                  {shortLabel(c.label)}
                </th>
              ))}
              {f.docsColumn ? (
                <th scope="col" className="px-3 py-2 font-medium">
                  {t("docs.column")}
                </th>
              ) : null}
            </tr>
          </thead>
          <tbody className="divide-y">
            {rows.map((r, i) => (
              <tr key={(r.id as string) ?? i} className="align-top">
                <td className="px-3 py-2 text-muted-foreground tabular-nums">{i + 1}</td>
                {cols.map((c) => (
                  <td key={c.name} className={cn("px-3 py-2", c.control === "textarea" ? "min-w-45 whitespace-pre-line" : "whitespace-nowrap", alignOf(c), alignOf(c) && "tabular-nums")}>
                    {display(c, r[c.name], r, ctx) ?? <span className="text-muted-foreground">—</span>}
                  </td>
                ))}
                {f.docsColumn ? (
                  <td className="px-3 py-2">
                    <RowDocs docs={(r._docs as DocRef[] | undefined) ?? []} missing={(r._missing as string[] | undefined) ?? []} upload={(r._upload as RowDocsUpload | null | undefined) ?? null} />
                  </td>
                ) : null}
              </tr>
            ))}
          </tbody>
          {f.totals && f.totals.length > 0 ? (
            // Totals sit in the money column (the last amount column), the final one in bold.
            <tfoot className="border-t bg-muted/30">
              {f.totals.map((tt) => {
                const v = tt.compute(rows, values);
                const at = moneyAt >= 0 ? moneyAt : cols.length - 1;
                const after = cols.length - 1 - at + (f.docsColumn ? 1 : 0);
                return (
                  <tr key={tt.label} className={cn(tt.strong && "border-t")}>
                    <th scope="row" colSpan={at + 1} className={cn("px-3 py-1.5 text-right", tt.strong ? "font-bold" : "font-normal text-muted-foreground")}>
                      {tl(tt.label)}
                    </th>
                    <td className={cn("px-3 py-1.5 text-right whitespace-nowrap tabular-nums", tt.strong ? "font-bold" : "font-medium")}>{totalText(v, tt.format)}</td>
                    {after > 0 ? <td colSpan={after} /> : null}
                  </tr>
                );
              })}
            </tfoot>
          ) : null}
        </table>
      </dd>
    </div>
  );
}

/** Groups for the view: the schema's viewGroups when it has them, otherwise its sections. */
function groupsOf(schema: FormSchema, sections: FormSection[]): { title?: string; fields: Field[] }[] {
  if (!schema.viewGroups) return sections.map((s) => ({ title: s.title, fields: s.fields }));
  const byName = new Map(sections.flatMap((s) => s.fields).map((f) => [f.name, f]));
  const used = new Set<string>();
  const groups: { title?: string; fields: Field[] }[] = schema.viewGroups.map((g) => ({
    title: g.title,
    fields: g.fields.map((n) => byName.get(n)).filter((f): f is Field => {
      if (f) used.add(f.name);
      return !!f;
    }),
  }));
  const rest = [...byName.values()].filter((f) => !used.has(f.name));
  if (rest.length) groups.push({ title: undefined, fields: rest });
  return groups;
}

/**
 * Read-only view of a saved record: short labels, only the fields that have a value, grouped into
 * cards. An Edit button (when allowed) switches the page to the form.
 */
export function RecordView({
  schema,
  sections,
  values,
  ctx,
  recordId,
  onEdit,
  record,
  pending,
}: {
  schema: FormSchema;
  sections: FormSection[];
  values: Values;
  ctx: FormComputeContext;
  recordId: string | null;
  onEdit?: () => void;
  /** The saved row (status and decision dates are not form fields). */
  record?: Values | null;
  /** The step waiting on the signed-in person: a rectangular stamp in place of the round seal. */
  pending?: PendingStep | null;
}) {
  const groups = groupsOf(schema, sections);
  const row = { ...values, ...(record ?? {}) };
  return (
    <div className="space-y-4">
      {groups.map((g, i) => {
        // A group whose fields are all for other answers is left out.
        if (g.fields.length > 0 && g.fields.every((f) => f.showWhen && !conditionMet(f.showWhen, values))) return null;
        const items = g.fields.map((f) => <FieldItem key={f.name} f={f} values={values} ctx={ctx} recordId={recordId} schema={schema} />);
        const showEdit = !!onEdit && i === 0;
        // Requests: the status seal (as on the printed document) on the right of the details card.
        const seal = i === 0 && schema.isRequest && typeof row.status === "string" ? sealFor(row.status as string) : null;
        const stamp = i === 0 && schema.isRequest && pending ? pending : null;
        const sealOn = (seal === "submitted" ? row.submitted_at : (row.approved_at ?? row.updated_at)) as string | null | undefined;
        return (
          <section key={i} className="page-card p-4 md:p-5">
            {g.title || showEdit ? (
              <div className="mb-3 flex items-center justify-between gap-3">
                {g.title ? <h2 className="text-sm font-semibold tracking-wide text-muted-foreground uppercase">{tl(g.title)}</h2> : <span />}
                <span className="flex items-center gap-2">
                  {showEdit ? (
                    <Button type="button" variant="outline" size="sm" className="h-9" onClick={onEdit}>
                      <Pencil /> {t("common.edit")}
                    </Button>
                  ) : null}
                </span>
              </div>
            ) : null}
            {stamp ? (
              <div className="flex flex-col-reverse items-stretch gap-4 sm:flex-row sm:items-start">
                <dl className="grid min-w-0 flex-1 gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">{items}</dl>
                {/* The authoriser's stamp: what this request asks of them. */}
                <PendingStamp pending={stamp} className="w-full max-w-48 shrink-0 self-center sm:w-44 sm:-rotate-[4deg]" />
              </div>
            ) : seal ? (
              <div className="flex items-start gap-4">
                <dl className="grid min-w-0 flex-1 gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">{items}</dl>
                {/* Dark mode: a light disc behind the stamp so its ink stays readable. */}
                <div className="w-24 shrink-0 self-center sm:w-36 dark:rounded-full dark:bg-white/95 dark:p-1">
                  <StatusSeal status={seal} table={schema.table} date={sealOn ? formatDate(sealOn) : null} className="pointer-events-none w-full -rotate-[10deg] opacity-90" />
                </div>
              </div>
            ) : (
              <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">{items}</dl>
            )}
            <EmptyHint fields={g.fields} values={values} ctx={ctx} />
          </section>
        );
      })}
    </div>
  );
}

function EmptyHint({ fields, values, ctx }: { fields: Field[]; values: Values; ctx: FormComputeContext }) {
  const any = fields.some((f) => {
    if (f.control === "hidden" || !conditionMet(f.showWhen, values)) return false;
    if (f.control === "file") return true;
    if (f.control === "rows") return Array.isArray(values[f.name]) && (values[f.name] as unknown[]).length > 0;
    return display(f, values[f.name], values, ctx) !== null;
  });
  return any ? null : <p className="text-sm text-muted-foreground">{t("view.nothing_recorded")}</p>;
}
