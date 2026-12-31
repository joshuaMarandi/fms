"use client";

import { clearDraft, draftKey, readDraft, saveDraft } from "@/lib/form-drafts";
import * as React from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useForm, useFieldArray, useWatch, Controller, type FieldValues, type UseFormReturn } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import { ChevronRight, Pencil, Plus, Trash2 } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Switch } from "@/components/ui/switch";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Field as UiField, FieldDescription, FieldError, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field";
import { DatePicker } from "./date-picker";
import { SignatureField, type SignatureValue } from "./signature-field";
import { AttachmentsBox, StagedFilesContext, uploadAttachments, type StagedFiles } from "./attachments-box";
import { SearchSelect, toSearchOptions } from "./search-select";
import { FormActions } from "./form-actions";
import type { PendingStep } from "./pending-stamp";
import { RecordView, alignOf, display as displayValue, isMoney, shortLabel } from "./record-view";
import { FileFallbackContext, useFileFallback } from "./file-fallback";
import type { DocRef } from "./doc-button";
import { usePermissions } from "@/components/permissions/provider";
import { RouteDialogContext } from "@/components/shell/route-dialog";
import { saveRecord } from "@/lib/data/records";
import type { LoadedOptions } from "@/lib/data/records";
import {
  allFields,
  buildZod,
  conditionMet,
  defaultValues,
  draftEditable,
  fileLabels,
  toPayload,
  YEAR_OPTIONS,
  type Field,
  type FormComputeContext,
  type ItemsField,
  type FormSchema,
} from "@/lib/forms/schema";
import { startNavigationProgress } from "@/components/shell/navigation-progress";
import { cn, formatDate, formatNumber, formatTzs } from "@/lib/utils";
import { getSchema } from "@/modules/schemas";
import { hasKey, t } from "@/i18n";
import { previousAppPage } from "@/components/shell/breadcrumbs";

export type SchemaFormProps = {
  /** Key into src/modules/schemas.ts (schemas hold functions and cannot cross the server boundary) */
  schemaKey: string;
  record?: Record<string, unknown> | null;
  options?: LoadedOptions;
  /** After save, navigate to `${afterSavePath}/${id}` (a plain string so server pages can pass it) */
  afterSavePath?: string;
  cancelHref?: string;
  readOnly?: boolean;
  /** Extra values merged into the payload (for example a parent id) */
  extra?: Record<string, unknown>;
  revalidate?: string[];
  title?: string;
  /** Called after a successful save in addition to navigation */
  onSaved?: (id: string) => void;
  /** Open a saved record straight in the form instead of the read-only view. */
  startInEdit?: boolean;
  /** Per file field: files kept elsewhere to show when this record has none of its own. */
  fileFallback?: Record<string, DocRef[]>;
  children?: React.ReactNode;
  submitLabel?: string;
  /** The step of this request waiting on the signed-in person: their stamp on the details card. */
  pendingStep?: PendingStep | null;
};

function tl(key: string | undefined) {
  if (!key) return "";
  return hasKey(key) ? t(key) : key;
}

function formatAuto(v: unknown, format?: string, digits?: number) {
  if (v === null || v === undefined || v === "") return "—";
  switch (format) {
    case "tzs":
      return formatTzs(v as number);
    case "number":
      return formatNumber(v as number, digits ?? 1);
    case "km":
      return `${formatNumber(v as number, digits ?? 1)} km`;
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

export function SchemaForm(props: SchemaFormProps) {
  return (
    <FileFallbackContext.Provider value={props.fileFallback ?? {}}>
      <SchemaFormInner {...props} />
    </FileFallbackContext.Provider>
  );
}

/** Shared, so a form given no options keeps the same object between renders (no reset on each key). */
const NO_OPTIONS: LoadedOptions = {};

function SchemaFormInner({ schemaKey, record, options = NO_OPTIONS, afterSavePath, cancelHref, readOnly, extra, revalidate, onSaved, children, submitLabel, startInEdit, pendingStep }: SchemaFormProps) {
  const router = useRouter();
  const dialog = React.useContext(RouteDialogContext);
  const schema = getSchema(schemaKey);
  const { can, scope, session } = usePermissions();
  const ctx = React.useMemo<FormComputeContext>(
    () => ({ options, session: { fullName: session.fullName, userId: session.userId, driverId: session.driverId }, record }),
    [options, session, record],
  );
  // The person who recorded it may also change their own draft (or a rejected one) where the form allows it.
  const ownDraft =
    draftEditable(schema.creatorEditsDraft, record, session.userId) && can(schema.resource, "create");
  const canEdit = !readOnly && (record?.id ? can(schema.resource, "edit") || ownDraft : can(schema.resource, "create"));
  const ownOnly = scope(schema.resource, "create") === "own";
  const defaults = React.useMemo(() => {
    const d = defaultValues(schema, record, ctx);
    // A new record of someone who may only raise their own: the person fields are them (and not asked).
    if (!record?.id && ownOnly) for (const f of schema.sections.flatMap((x) => x.fields)) if (f.selfForOwn && !d[f.name]) d[f.name] = ctx.session.userId;
    return d;
  }, [schema, record, ctx, ownOnly]);
  // A saved record opens read-only; the form shows only after Edit (new records go straight to the form).
  const saved = !!record?.id;
  // "Edit" from a list opens the record straight in its form (?edit=1).
  const editParam = useSearchParams()?.get("edit") === "1";
  const [editing, setEditing] = React.useState(!!startInEdit || (saved && editParam && canEdit));

  const form = useForm<FieldValues>({
    defaultValues: defaults,
    resolver: async (values, context, opts) => zodResolver(buildZod(schema, values))(values, context, opts),
    mode: "onBlur",
  });

  // Prefill (new records): when a dependency changes, fill the dependent fields and row fields.
  const isNew = !record?.id;
  React.useEffect(() => {
    if (!isNew) return;
    const fields = allFields(schema);
    const run = (values: Record<string, unknown>, changed: string, onlyEmpty: boolean) => {
      const empty = (v: unknown) => v === undefined || v === null || v === "";
      for (const f of fields) {
        if (f.prefill?.deps.includes(changed) && (!onlyEmpty || empty(values[f.name]))) {
          const v = f.prefill.compute(values, ctx);
          if (v !== undefined) form.setValue(f.name, v ?? "", { shouldDirty: true });
        }
        if (f.control === "rows") {
          const rows = (values[f.name] as Record<string, unknown>[] | undefined) ?? [];
          for (const s of f.fields) {
            if (!s.prefill?.deps.includes(changed)) continue;
            rows.forEach((row, i) => {
              if (onlyEmpty && !empty(row?.[s.name])) return;
              const v = s.prefill!.compute(values, ctx, i);
              if (v !== undefined) form.setValue(`${f.name}.${i}.${s.name}`, v ?? "", { shouldDirty: true });
            });
          }
        }
      }
    };
    // Dependencies already set when the form opens (for example a vehicle chosen on the hub).
    const initial = form.getValues();
    for (const dep of new Set(fields.flatMap((f) => [...(f.prefill?.deps ?? []), ...(f.control === "rows" ? f.fields.flatMap((s) => s.prefill?.deps ?? []) : [])]))) {
      if (initial[dep] !== undefined && initial[dep] !== null && initial[dep] !== "") run(initial, dep, true);
    }
    // Each change of a top-level field (subscribe: the same updates as watch, without re-rendering).
    return form.subscribe({
      formState: { values: true },
      callback: ({ values, name: changed }) => {
        if (!changed || changed.includes(".")) return;
        run(values, changed, false);
      },
    });
  }, [isNew, schema, form, ctx]);
  // Unsaved entries are kept in this tab while typing; after a sign out and signing in again on the
  // same page they come back (see lib/form-drafts).
  const draft = draftKey(session.userId, schemaKey, (record?.id as string) ?? null);
  const typing = canEdit && (!saved || editing);
  React.useEffect(() => {
    if (!typing) return;
    const kept = readDraft(draft, (record?.updated_at as string | undefined) ?? null);
    if (kept) {
      form.reset({ ...form.getValues(), ...kept }, { keepDefaultValues: true });
      toast.info(t("form.draft_restored"), {
        action: {
          label: t("form.draft_discard"),
          onClick: () => {
            clearDraft(draft);
            form.reset(defaults);
          },
        },
      });
    }
    let timer: number | undefined;
    const unsubscribe = form.subscribe({
      formState: { values: true, isDirty: true },
      callback: ({ values, isDirty }) => {
        window.clearTimeout(timer);
        timer = window.setTimeout(() => (isDirty ? saveDraft(draft, values) : clearDraft(draft)), 600);
      },
    });
    return () => {
      window.clearTimeout(timer);
      unsubscribe();
    };
    // Once per form opened for typing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [typing, draft]);

  const [busy, setBusy] = React.useState(false);
  const formId = React.useId();
  // Fresh data from the server (after a save or another person's change): the form starts from it next time.
  React.useEffect(() => {
    // Only a saved record, shown read-only: a new record being typed is never reset.
    if (!editing && record?.id) form.reset(defaults);
  }, [defaults, editing, form, record?.id]);

  // Documents picked on a new record wait here and upload once the record has an id.
  const staged = React.useRef(new Map<string, StagedFiles>());
  const staging = React.useMemo(
    () => ({
      stage: (key: string, entry: StagedFiles | null) => {
        if (entry) staged.current.set(key, entry);
        else staged.current.delete(key);
      },
    }),
    [],
  );

  async function onSubmit(values: FieldValues) {
    // A new record: the documents it needs must be chosen first (they upload once it is saved).
    if (!saved) {
      const chosen = new Set([...staged.current.values()].flatMap((e) => e.files.map((f) => f.label)));
      const missing = allFields(schema)
        .flatMap((f) => (f.control === "file" && f.requiredLabels ? f.requiredLabels(values, ctx.options) : []))
        .map((k) => tl(k))
        .filter((l) => !chosen.has(l));
      if (missing.length) {
        toast.error(t("attachments.required_missing", { labels: missing.join(", ") }));
        return;
      }
    }
    setBusy(true);
    const { payload, children: rows } = toPayload(schema, values);
    const res = await saveRecord({ table: schema.table, id: (record?.id as string) ?? null, values: { ...payload, ...(extra ?? {}) }, children: rows, revalidate });
    if (res.ok && !saved && staged.current.size && session.companyId) {
      let count = 0;
      for (const entry of staged.current.values()) count += await uploadAttachments({ ...entry, rowId: res.data.id, companyId: session.companyId });
      if (count) toast.success(t("attachments.uploaded_count", { count }));
      staged.current.clear();
    }
    setBusy(false);
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    if (res.data.submitError) toast.warning(t("form.saved_not_submitted", { error: res.data.submitError }));
    else toast.success(res.data.sentAt ? t("travel.auto_send.saved_sent") : res.data.submitted ? t("form.saved_submitted") : t("common.saved"));
    clearDraft(draft);
    onSaved?.(res.data.id);
    setEditing(false);
    if (afterSavePath && !saved) {
      startNavigationProgress();
      router.push(`${afterSavePath}/${res.data.id}`);
      router.refresh();
    } else {
      router.refresh();
    }
  }

  const sections = schema.sections.filter(
    (s) => (!s.resource || can(s.resource, "view")) && (!s.showWhenSaved || (!!record && conditionMet(s.showWhenSaved, record))),
  );
  const watched = useWatch({ control: form.control }) as Record<string, unknown>;

  if (saved && !editing) {
    return (
      <div className="space-y-6">
        <RecordView schema={schema} sections={sections} values={defaults} record={record} ctx={ctx} recordId={record!.id as string} onEdit={canEdit ? () => setEditing(true) : undefined} pending={pendingStep} />
        {children}
      </div>
    );
  }

  if (!saved && !canEdit) {
    return <p className="page-card p-4 text-sm text-muted-foreground">{t("view.nothing_recorded")}</p>;
  }

  const cancel = saved
    ? () => {
        clearDraft(draft);
        form.reset(defaults);
        setEditing(false);
      }
    : dialog
      ? () => {
          clearDraft(draft);
          dialog.close();
        }
      : cancelHref
      ? () => {
          clearDraft(draft);
          // Back to where the form was opened from (a vehicle, a month...), else the module's page.
          const prev = previousAppPage();
          const ok = prev && prev.startsWith("/") && !prev.startsWith("//") && !/\/new(\?|$)/.test(prev) && prev.split("?")[0] !== window.location.pathname;
          router.push(ok ? prev : cancelHref);
        }
      : undefined;

  return (
    <StagedFilesContext.Provider value={saved ? null : staging}>
    <form
      id={formId}
      onSubmit={(e) => form.handleSubmit(onSubmit, () => toast.error(t("form.fix_errors")))(e)}
      className="space-y-6"
      data-dirty={form.formState.isDirty ? "true" : undefined}
      noValidate
    >
      {sections.map((section, i) => {
        // A section whose fields are all for other answers (for example the daily part of a km rental) is left out.
        if (section.fields.length > 0 && section.fields.every((f) => f.showWhen && !conditionMet(f.showWhen, watched))) return null;
        const body = (
          <div className="grid gap-4 md:grid-cols-2 @5xl/dialog:grid-cols-3">
            {section.fields.map((f) => (
              <FieldRenderer key={f.name} field={f} form={form} ctx={ctx} disabled={!canEdit || (!!f.editResource && !can(f.editResource, "edit"))} recordId={(record?.id as string) ?? null} schema={schema} />
            ))}
          </div>
        );
        if (section.collapsible && section.title) {
          return (
            <Collapsible key={i} defaultOpen={section.defaultOpen ?? true} className="group/section page-card">
              <CollapsibleTrigger asChild>
                <button type="button" className="flex w-full items-center gap-3 rounded-xl p-4 text-left hover:bg-muted/40 md:px-6">
                  <ChevronRight className="size-5 shrink-0 text-muted-foreground transition-transform group-data-[state=open]/section:rotate-90" aria-hidden="true" />
                  <span className="min-w-0 flex-1">
                    <span className="block text-base font-semibold">{tl(section.title)}</span>
                    {section.description ? <span className="block text-sm text-muted-foreground">{tl(section.description)}</span> : null}
                  </span>
                </button>
              </CollapsibleTrigger>
              {/* forceMount keeps typed values and added rows while a section is closed */}
              <CollapsibleContent forceMount className="px-4 pb-4 data-[state=closed]:hidden md:px-6 md:pb-6">
                {body}
              </CollapsibleContent>
            </Collapsible>
          );
        }
        return (
          <section key={i} className="page-card p-4 md:p-6">
            {section.title ? (
              <div className="mb-4">
                <h2 className="text-base font-semibold">{tl(section.title)}</h2>
                {section.description ? <p className="text-sm text-muted-foreground">{tl(section.description)}</p> : null}
              </div>
            ) : null}
            {body}
          </section>
        );
      })}
      {children}
      {canEdit ? <FormActions formId={formId} busy={busy} saveLabel={submitLabel} onCancel={cancel} /> : null}
    </form>
    </StagedFilesContext.Provider>
  );
}

function FieldRenderer({ field: f, form, ctx, disabled, recordId, schema, prefix, rowIndex }: { field: Field; form: UseFormReturn<FieldValues>; ctx: FormComputeContext; disabled: boolean; recordId: string | null; schema: FormSchema; prefix?: string; rowIndex?: number }) {
  const name = prefix ? `${prefix}.${f.name}` : f.name;
  const fallback = useFileFallback(f.name);
  const { scope } = usePermissions();
  const ownOnly = scope(schema.resource, "create") === "own";
  const values = form.watch();
  const scopeValues = prefix ? (getPath(values, prefix) as Record<string, unknown>) ?? {} : values;
  if (!conditionMet(f.showWhen, scopeValues)) return null;
  // A driver's own record: the driver is them, so the field is not asked.
  if (f.selfForDriver && ctx.session.driverId && (!recordId || !scopeValues[f.name] || scopeValues[f.name] === ctx.session.driverId)) return null;
  // Someone who may only raise their own records: the record is for them, so the field is not asked.
  if (f.selfForOwn && ownOnly && (!recordId || !scopeValues[f.name] || scopeValues[f.name] === ctx.session.userId)) return null;
  const error = getPath(form.formState.errors, name) as { message?: string } | undefined;
  const id = `f-${name.replace(/\./g, "-")}`;
  const label = tl(f.labelBy?.(scopeValues) ?? f.label);
  // Wide fields take the whole row (two columns on a page, three in a large dialog).
  const span = f.colSpan === 2 || f.control === "textarea" || f.control === "rows" || f.control === "items" || f.control === "checkbox_group" || f.control === "signature" || f.control === "file" ? "md:col-span-2 @5xl/dialog:col-span-3" : "";
  const isDisabled = disabled || !!f.readOnly || (!!f.lockWhen && f.lockWhen(values, ctx, rowIndex));

  const wrap = (control: React.ReactNode, opts?: { noLabel?: boolean }) => (
    <UiField className={cn(span)} data-invalid={!!error}>
      {!opts?.noLabel ? (
        <FieldLabel htmlFor={id}>
          {label}
          {f.required ? <span className="text-danger" aria-hidden="true"> *</span> : null}
        </FieldLabel>
      ) : null}
      {control}
      {f.description ? <FieldDescription>{tl(f.description)}</FieldDescription> : null}
      {error?.message ? <FieldError>{error.message}</FieldError> : null}
    </UiField>
  );

  switch (f.control) {
    case "hidden":
      return <input type="hidden" {...form.register(name)} />;
    case "text":
    case "email":
    case "tel":
    {
      const reg = form.register(name);
      const noSpaces = f.control === "text" && f.noSpaces;
      return wrap(
        <Input
          id={id}
          type={f.control === "text" ? "text" : f.control}
          inputMode={f.control === "tel" ? "tel" : undefined}
          disabled={isDisabled}
          aria-invalid={!!error}
          placeholder={f.placeholder ? tl(f.placeholder) : undefined}
          className="h-10"
          {...reg}
          onKeyDown={noSpaces ? (e) => e.key === " " && e.preventDefault() : undefined}
          onChange={(e) => {
            if (noSpaces && /\s/.test(e.target.value)) e.target.value = e.target.value.replace(/\s+/g, "");
            return reg.onChange(e);
          }}
        />,
      );
    }
    case "textarea":
      if (f.linesAddLabel) {
        return wrap(
          <Controller
            control={form.control}
            name={name}
            render={({ field }) => <LinesEditor id={id} value={(field.value as string) ?? ""} onChange={field.onChange} disabled={isDisabled} addLabel={tl(f.linesAddLabel)} placeholder={f.placeholder ? tl(f.placeholder) : undefined} />}
          />,
        );
      }
      return wrap(<Textarea id={id} rows={3} disabled={isDisabled} aria-invalid={!!error} placeholder={f.placeholder ? tl(f.placeholder) : undefined} {...form.register(name)} />);
    case "number":
      return wrap(
        <div className="relative">
          <Input id={id} type="number" inputMode="decimal" step={f.step ?? (f.integer ? 1 : "any")} min={f.min} max={f.max} disabled={isDisabled} aria-invalid={!!error} className={cn("h-10", f.unit && "pr-14")} {...form.register(name)} />
          {f.unit ? <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-sm text-muted-foreground">{f.unit}</span> : null}
        </div>,
      );
    case "time":
      return wrap(<Input id={id} type="time" disabled={isDisabled} aria-invalid={!!error} className="h-10" {...form.register(name)} />);
    case "datetime":
      return wrap(<Input id={id} type="datetime-local" disabled={isDisabled} aria-invalid={!!error} className="h-10" {...form.register(name)} />);
    case "date":
      return wrap(
        <Controller control={form.control} name={name} render={({ field }) => <DatePicker id={id} value={field.value as string} onChange={(v) => field.onChange(v ?? "")} disabled={isDisabled} />} />,
      );
    case "year":
      return wrap(
        <Controller
          control={form.control}
          name={name}
          render={({ field }) => (
            <Select value={field.value ? String(field.value) : ""} onValueChange={(v) => field.onChange(v)} disabled={isDisabled}>
              <SelectTrigger id={id} className="h-10 w-full" aria-invalid={!!error}>
                <SelectValue placeholder={t("common.select_placeholder")} />
              </SelectTrigger>
              <SelectContent>
                {YEAR_OPTIONS(f.from ?? 1980).map((o) => (
                  <SelectItem key={o.value} value={o.value}>
                    {o.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        />,
      );
    case "select": {
      const sourceOpts = f.source ? (ctx.options[f.source] ?? []).filter((o) => !f.sourceFilter || f.sourceFilter(o, scopeValues, ctx)) : [];
      const own = f.optionsBy ? f.optionsBy(scopeValues) : f.options;
      const opts = own ? own.map((o) => ({ ...o, label: tl(o.label) })) : sourceOpts;
      // The chosen option's explanation, under the list (for example what a crash category covers).
      const chosenHint = own?.find((o) => String(o.value) === String(getPath(values, name) ?? ""))?.hint;
      return wrap(
        <>
        <Controller
          control={form.control}
          name={name}
          render={({ field }) =>
            f.source || opts.length > 8 ? (
              <SearchSelect
                id={id}
                value={(field.value as string) ?? ""}
                onChange={(v) => field.onChange(v)}
                options={f.source ? toSearchOptions(sourceOpts) : opts}
                disabled={isDisabled}
                invalid={!!error}
              />
            ) : (
              <Select value={(field.value as string) ?? ""} onValueChange={(v) => field.onChange(v ?? "")} disabled={isDisabled}>
                <SelectTrigger id={id} className="h-10 w-full" aria-invalid={!!error}>
                  <SelectValue placeholder={t("common.select_placeholder")} />
                </SelectTrigger>
                <SelectContent>
                  {opts.map((o) => (
                    <SelectItem key={o.value} value={o.value}>
                      {o.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )
          }
        />
        {chosenHint ? <p className="rounded-md border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">{tl(chosenHint)}</p> : null}
        </>,
      );
    }
    case "radio":
      return (
        <FieldSet className={cn(span)} data-invalid={!!error}>
          <FieldLegend variant="label">
            {label}
            {f.required ? <span className="text-danger" aria-hidden="true"> *</span> : null}
          </FieldLegend>
          <Controller
            control={form.control}
            name={name}
            render={({ field }) => (
              <RadioGroup value={(field.value as string) ?? ""} onValueChange={field.onChange} disabled={isDisabled} className={cn(f.inline ? "flex flex-wrap gap-4" : "grid gap-2")}>
                {f.options.map((o) => (
                  <label key={o.value} className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border px-3 py-2 text-sm has-data-[state=checked]:border-primary has-data-[state=checked]:bg-primary/5">
                    <RadioGroupItem value={o.value} id={`${id}-${o.value}`} />
                    {o.hint ? (
                      <span className="min-w-0">
                        <span className="block font-medium">{tl(o.label)}</span>
                        <span className="block text-xs text-muted-foreground">{tl(o.hint)}</span>
                      </span>
                    ) : (
                      <span>{tl(o.label)}</span>
                    )}
                  </label>
                ))}
              </RadioGroup>
            )}
          />
          {f.description ? <FieldDescription>{tl(f.description)}</FieldDescription> : null}
          {error?.message ? <FieldError>{error.message}</FieldError> : null}
        </FieldSet>
      );
    case "checkbox":
      return (
        <UiField className={cn(span)} data-invalid={!!error}>
          <Controller
            control={form.control}
            name={name}
            render={({ field }) => (
              <label className="flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border px-3 py-2 text-sm">
                <Checkbox id={id} checked={!!field.value} onCheckedChange={(c) => field.onChange(!!c)} disabled={isDisabled} className="mt-0.5" />
                <span>
                  {label}
                  {f.required ? <span className="text-danger" aria-hidden="true"> *</span> : null}
                  {f.description ? <span className="block text-xs text-muted-foreground">{tl(f.description)}</span> : null}
                </span>
              </label>
            )}
          />
          {error?.message ? <FieldError>{error.message}</FieldError> : null}
        </UiField>
      );
    case "switch":
      return (
        <UiField orientation="horizontal" className={cn(span, "rounded-lg border px-3 py-2")}>
          <FieldLabel htmlFor={id} className="flex-1">
            {label}
            {f.description ? <span className="block text-xs font-normal text-muted-foreground">{tl(f.description)}</span> : null}
          </FieldLabel>
          <Controller control={form.control} name={name} render={({ field }) => <Switch id={id} checked={!!field.value} onCheckedChange={field.onChange} disabled={isDisabled} />} />
        </UiField>
      );
    case "checkbox_group":
      return (
        <FieldSet className={cn(span)} data-invalid={!!error}>
          <FieldLegend variant="label">
            {label}
            {f.required ? <span className="text-danger" aria-hidden="true"> *</span> : null}
          </FieldLegend>
          <Controller
            control={form.control}
            name={name}
            render={({ field }) => {
              const current = (field.value as string[]) ?? [];
              return (
                <div className={cn("grid gap-2", f.columns === 3 ? "sm:grid-cols-3" : f.columns === 1 ? "" : "sm:grid-cols-2")}>
                  {(f.source ? (ctx.options[f.source] ?? []) : f.options).map((o) => (
                    <label key={o.value} className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border px-3 py-2 text-sm has-data-[state=checked]:border-primary has-data-[state=checked]:bg-primary/5">
                      <Checkbox
                        id={`${id}-${o.value}`}
                        checked={current.includes(o.value)}
                        disabled={isDisabled}
                        onCheckedChange={(c) => field.onChange(c ? [...current, o.value] : current.filter((x) => x !== o.value))}
                      />
                      <span>{tl(o.label)}</span>
                    </label>
                  ))}
                </div>
              );
            }}
          />
          {f.description ? <FieldDescription>{tl(f.description)}</FieldDescription> : null}
          {error?.message ? <FieldError>{error.message}</FieldError> : null}
        </FieldSet>
      );
    case "signature":
      return wrap(
        <Controller control={form.control} name={name} render={({ field }) => (
              <SignatureField id={id} value={field.value as SignatureValue | null} onChange={field.onChange} disabled={isDisabled} signer={f.signer ? { name: f.signer(scopeValues, ctx) } : undefined} />
            )}
          />,
        { noLabel: false },
      );
    case "auto": {
      const v = f.compute ? f.compute(scopeValues, ctx) : scopeValues[f.name];
      return wrap(
        <div id={id} className="flex h-10 items-center rounded-lg border bg-muted/50 px-3 text-sm tabular-nums" aria-readonly="true">
          {formatAuto(v, f.format, f.digits)}
        </div>,
      );
    }
    case "file":
      return (
        <div className={cn(span)}>
          <p className="mb-2 text-sm font-medium">{label}</p>
          <AttachmentsBox table={schema.table} rowId={recordId} resource={schema.resource} bucket={f.bucket} labels={f.labels || f.labelsFrom ? fileLabels(f, ctx.options).map(tl) : undefined} multiple={f.multiple} sensitive={f.sensitive} readOnly={isDisabled} attachMissing fallback={fallback} />
        </div>
      );
    case "items":
      return <ItemsFieldEditor field={f} form={form} ctx={ctx} disabled={isDisabled} name={name} />;
    case "rows":
      return <RowsField field={f} form={form} ctx={ctx} disabled={isDisabled} name={name} schema={schema} recordId={recordId} />;
  }
}

function RowsField({ field: f, form, ctx, disabled, name, schema, recordId }: { field: Extract<Field, { control: "rows" }>; form: UseFormReturn<FieldValues>; ctx: FormComputeContext; disabled: boolean; name: string; schema: FormSchema; recordId: string | null }) {
  const { fields: rows, append, remove } = useFieldArray({ control: form.control, name });
  const values = form.watch();
  const rowValues = (getPath(values, name) as Record<string, unknown>[]) ?? [];
  const error = getPath(form.formState.errors, name) as { message?: string; root?: { message?: string } } | undefined;

  // Chained fields: each row after the first takes the previous row's value (for example km start = previous km end).
  const chained = f.fields.filter((s) => s.chainFrom);
  const chainKey = JSON.stringify(rowValues.map((r) => chained.map((s) => [r?.[s.chainFrom!], r?.[s.name]])));
  React.useEffect(() => {
    if (disabled || chained.length === 0) return;
    rowValues.forEach((row, i) => {
      if (i === 0) return;
      for (const s of chained) {
        const want = rowValues[i - 1]?.[s.chainFrom!] ?? "";
        if ((row?.[s.name] ?? "") !== want) form.setValue(`${name}.${i}.${s.name}`, want, { shouldDirty: true });
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chainKey, disabled]);

  if (f.dialog) return <DialogRows f={f} form={form} ctx={ctx} disabled={disabled} name={name} schema={schema} recordId={recordId} rows={rows} append={append} remove={remove} values={values} rowValues={rowValues} error={error} />;

  return (
    <FieldSet className="md:col-span-2">
      <div className="flex items-center justify-between">
        <FieldLegend variant="label">{tl(f.label)}</FieldLegend>
        {!disabled && (!f.maxRows || rows.length < f.maxRows) ? (
          <Button type="button" variant="outline" size="sm" onClick={() => append(f.defaultRow ? f.defaultRow(values, rowValues, ctx) : defaultRow(f))}>
            <Plus /> {f.addLabel ? tl(f.addLabel) : t("common.add_row")}
          </Button>
        ) : null}
      </div>
      {f.description ? <FieldDescription>{tl(f.description)}</FieldDescription> : null}
      <div className="space-y-3">
        {rows.length === 0 ? <p className="rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground">{t("common.empty_title")}</p> : null}
        {/* Newest row first, right under the Add button. The data keeps its order (row 1 is the first), so
            chained values such as km start = previous km end still follow the rows in sequence. */}
        {rows
          .map((row, idx) => ({ row, idx }))
          .reverse()
          .map(({ row, idx }) => (
          <div key={row.id} className="relative rounded-lg border p-3">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-medium text-muted-foreground">
                {t("common.row")} {idx + 1}
              </span>
              {!disabled && (!f.minRows || rows.length > f.minRows) ? (
                <Button type="button" variant="ghost" size="sm" className="text-danger" onClick={() => remove(idx)} aria-label={t("common.remove_row")}>
                  <Trash2 /> {t("common.remove_row")}
                </Button>
              ) : null}
            </div>
            <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
              {f.fields.map((sub) => (
                <FieldRenderer key={sub.name} field={{ ...sub, colSpan: sub.colSpan }} form={form} ctx={ctx} disabled={disabled} recordId={recordId} schema={schema} prefix={`${name}.${idx}`} rowIndex={idx} />
              ))}
            </div>
          </div>
          ))}
      </div>
      {f.totals && f.totals.length > 0 ? (
        <dl className="mt-2 grid gap-2 rounded-lg bg-muted/50 p-3 text-sm sm:grid-cols-3">
          {f.totals.map((tt) => (
            <div key={tt.label}>
              <dt className="text-xs text-muted-foreground">{tl(tt.label)}</dt>
              <dd className={cn("font-medium tabular-nums", tt.strong && "text-base font-semibold text-primary")}>{formatAuto(tt.compute(rowValues, values), tt.format)}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {error?.message || error?.root?.message ? <FieldError>{error.message ?? error.root?.message}</FieldError> : null}
    </FieldSet>
  );
}

/** A short list inside a row (for example the spares used on a line of work): a small table with Add and Remove. */
function ItemsFieldEditor({ field: f, form, ctx, disabled, name }: { field: ItemsField; form: UseFormReturn<FieldValues>; ctx: FormComputeContext; disabled: boolean; name: string }) {
  const { fields: items, append, remove } = useFieldArray({ control: form.control, name });
  const list = (getPath(form.watch(), name) as Record<string, unknown>[] | undefined) ?? [];
  const id = `f-${name.replace(/\./g, "-")}`;
  return (
    <div className="md:col-span-2 lg:col-span-3">
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <span className="text-sm font-medium">{tl(f.label)}</span>
        {!disabled ? (
          <Button type="button" variant="outline" size="sm" onClick={() => append(Object.fromEntries(f.fields.filter((s) => s.control !== "auto").map((s) => [s.name, ""])), { focusName: `${name}.${items.length}.${f.fields[0]!.name}` })}>
            <Plus /> {tl(f.addLabel)}
          </Button>
        ) : null}
      </div>
      {items.length ? (
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full min-w-130 text-sm">
            <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
              <tr>
                {f.fields.map((s) => (
                  <th key={s.name} scope="col" className={cn("px-2 py-2 font-medium", s.control !== "text" && "w-36", s.control === "auto" && "text-right")}>
                    {tl(s.label)}
                    {s.control === "number" && s.unit ? ` (${s.unit})` : ""}
                  </th>
                ))}
                {!disabled ? (
                  <th scope="col" className="w-10">
                    <span className="sr-only">{t("common.actions")}</span>
                  </th>
                ) : null}
              </tr>
            </thead>
            <tbody className="divide-y">
              {items.map((item, i) => (
                <tr key={item.id} className="align-top">
                  {f.fields.map((s) => {
                    const at = `${name}.${i}.${s.name}`;
                    if (s.control === "auto") {
                      return (
                        <td key={s.name} className="px-2 py-3.5 text-right font-medium whitespace-nowrap tabular-nums">
                          {formatAuto(s.compute?.(list[i] ?? {}, ctx), s.format, s.digits)}
                        </td>
                      );
                    }
                    const error = getPath(form.formState.errors, at) as { message?: string } | undefined;
                    const isNumber = s.control === "number";
                    return (
                      <td key={s.name} className="px-2 py-2">
                        <Input id={`${id}-${i}-${s.name}`} aria-label={`${tl(s.label)} ${i + 1}`} type={isNumber ? "number" : "text"} inputMode={isNumber ? "decimal" : undefined} step={isNumber ? "any" : undefined} min={isNumber ? 0 : undefined} disabled={disabled} aria-invalid={!!error} className="h-10" {...form.register(at)} />
                        {error?.message ? <FieldError className="mt-1">{error.message}</FieldError> : null}
                      </td>
                    );
                  })}
                  {!disabled ? (
                    <td className="px-1 py-2">
                      <Button type="button" variant="ghost" size="icon" className="text-danger" onClick={() => remove(i)} aria-label={`${t("common.remove_row")} ${i + 1}`}>
                        <Trash2 />
                      </Button>
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  );
}

/**
 * Rows added one by one in a dialog (Add traveller, Add response): the rows show as a table with Edit
 * and Remove; the dialog holds one row's fields. A row added and then cancelled is taken out again.
 */
function DialogRows({ f, form, ctx, disabled, name, schema, recordId, rows, append, remove, values, rowValues, error }: {
  f: Extract<Field, { control: "rows" }>;
  form: UseFormReturn<FieldValues>;
  ctx: FormComputeContext;
  disabled: boolean;
  name: string;
  schema: FormSchema;
  recordId: string | null;
  rows: { id: string }[];
  append: (v: Record<string, unknown>) => void;
  remove: (i: number) => void;
  values: Record<string, unknown>;
  rowValues: Record<string, unknown>[];
  error: { message?: string; root?: { message?: string } } | undefined;
}) {
  // The row open in the dialog, and whether it was just added (Cancel then removes it).
  const [open, setOpen] = React.useState<{ idx: number; isNew: boolean; before?: Record<string, unknown> } | null>(null);
  const cols = f.fields.filter((s) => s.control !== "hidden" && s.control !== "file");
  const canAdd = !disabled && (!f.maxRows || rows.length < f.maxRows);
  const canRemove = !disabled && (!f.minRows || rows.length > f.minRows);

  function add() {
    const idx = rows.length;
    append(f.defaultRow ? f.defaultRow(values, rowValues, ctx) : defaultRow(f));
    setOpen({ idx, isNew: true });
  }
  function cancel() {
    if (!open) return;
    if (open.isNew) remove(open.idx);
    else if (open.before) form.setValue(`${name}.${open.idx}`, open.before, { shouldDirty: true });
    setOpen(null);
  }
  async function done() {
    if (!open) return;
    const names = f.fields.map((s) => `${name}.${open.idx}.${s.name}`);
    const ok = await form.trigger(names);
    if (ok) setOpen(null);
  }

  return (
    <FieldSet className="md:col-span-2 @5xl/dialog:col-span-3">
      <div className="flex items-center justify-between gap-2">
        <FieldLegend variant="label">
          {tl(f.label)} {rows.length ? <span className="tabular-nums text-muted-foreground">({rows.length})</span> : null}
          {f.minRows ? <span className="text-danger" aria-hidden="true"> *</span> : null}
        </FieldLegend>
        {canAdd ? (
          <Button type="button" variant="outline" size="sm" onClick={add}>
            <Plus /> {f.addLabel ? tl(f.addLabel) : t("common.add_row")}
          </Button>
        ) : null}
      </div>
      {f.description ? <FieldDescription>{tl(f.description)}</FieldDescription> : null}
      {rows.length === 0 ? (
        <p className="rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground">{t("common.empty_title")}</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full min-w-120 text-sm">
            <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="w-8 px-3 py-2 font-medium">#</th>
                {cols.map((c) => (
                  <th key={c.name} scope="col" className={cn("px-3 py-2 font-medium", alignOf(c))}>
                    {shortLabel(c.label)}
                  </th>
                ))}
                {!disabled ? (
                  <th scope="col" className="px-3 py-2">
                    <span className="sr-only">{t("common.actions")}</span>
                  </th>
                ) : null}
              </tr>
            </thead>
            <tbody className="divide-y">
              {rows.map((row, idx) => {
                const r = rowValues[idx] ?? {};
                return (
                  <tr key={row.id} className="align-top">
                    <td className="px-3 py-2 text-muted-foreground tabular-nums">{idx + 1}</td>
                    {cols.map((c) => (
                      <td key={c.name} className={cn("px-3 py-2", c.control === "textarea" ? "min-w-50 whitespace-pre-line" : "whitespace-nowrap", alignOf(c), alignOf(c) && "tabular-nums")}>
                        {displayValue(c, r[c.name], r, ctx) ?? <span className="text-muted-foreground">—</span>}
                      </td>
                    ))}
                    {!disabled ? (
                      <td className="px-2 py-1 text-right whitespace-nowrap">
                        <Button type="button" variant="ghost" size="sm" onClick={() => setOpen({ idx, isNew: false, before: { ...r } })}>
                          <Pencil /> {t("common.edit")}
                        </Button>
                        {canRemove ? (
                          <Button type="button" variant="ghost" size="sm" className="text-danger" onClick={() => remove(idx)} aria-label={`${t("common.remove_row")} ${idx + 1}`}>
                            <Trash2 />
                          </Button>
                        ) : null}
                      </td>
                    ) : null}
                  </tr>
                );
              })}
            </tbody>
            {f.totals && f.totals.length > 0 ? (
              // Totals in the amount column (the last money column), the final one in bold.
              <tfoot className="border-t bg-muted/30">
                {f.totals.map((tt) => {
                  const at = Math.max(0, cols.map(isMoney).lastIndexOf(true) >= 0 ? cols.map(isMoney).lastIndexOf(true) : cols.length - 1);
                  const after = cols.length - 1 - at + (disabled ? 0 : 1);
                  return (
                    <tr key={tt.label} className={cn(tt.strong && "border-t")}>
                      <th scope="row" colSpan={at + 1} className={cn("px-3 py-1.5 text-right", tt.strong ? "font-bold" : "font-normal text-muted-foreground")}>
                        {tl(tt.label)}
                      </th>
                      <td className={cn("px-3 py-1.5 text-right whitespace-nowrap tabular-nums", tt.strong ? "font-bold" : "font-medium")}>{formatAuto(tt.compute(rowValues, values), tt.format)}</td>
                      {after > 0 ? <td colSpan={after} /> : null}
                    </tr>
                  );
                })}
              </tfoot>
            ) : null}
          </table>
        </div>
      )}
      {error?.message || error?.root?.message ? <FieldError>{error.message ?? error.root?.message}</FieldError> : null}

      <Dialog open={!!open} onOpenChange={(o) => (o ? null : cancel())}>
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>{open?.isNew ? tl(f.dialogTitle ?? f.addLabel ?? f.label) : `${tl(f.label)}: ${t("common.row")} ${(open?.idx ?? 0) + 1}`}</DialogTitle>
            <DialogDescription className="sr-only">{tl(f.label)}</DialogDescription>
          </DialogHeader>
          {open ? (
            <div
              className="grid gap-3"
              onKeyDown={(e) => {
                // Enter adds the row (it must not send the whole form).
                if (e.key === "Enter" && (e.target as HTMLElement).tagName !== "TEXTAREA") {
                  e.preventDefault();
                  void done();
                }
              }}
            >
              {f.fields.map((s) => (
                <FieldRenderer key={s.name} field={{ ...s, colSpan: undefined }} form={form} ctx={ctx} disabled={disabled} recordId={recordId} schema={schema} prefix={`${name}.${open.idx}`} rowIndex={open.idx} />
              ))}
            </div>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={cancel}>
              {t("common.cancel")}
            </Button>
            <Button type="button" onClick={() => void done()}>
              {open?.isNew ? (f.addLabel ? tl(f.addLabel) : t("common.add_row")) : t("common.save")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </FieldSet>
  );
}

function defaultRow(f: Extract<Field, { control: "rows" }>) {
  const r: Record<string, unknown> = {};
  for (const sub of f.fields) {
    r[sub.name] = sub.control === "checkbox" || sub.control === "switch" ? false : sub.control === "checkbox_group" ? [] : sub.control === "auto" ? null : "";
  }
  return r;
}

function getPath(obj: unknown, path: string): unknown {
  return path.split(".").reduce<unknown>((acc, k) => (acc && typeof acc === "object" ? (acc as Record<string, unknown>)[k] : undefined), obj);
}

/** A list of lines, one box each, with Add and Remove; the value is the lines joined by new lines. */
function LinesEditor({ id, value, onChange, disabled, addLabel, placeholder }: { id: string; value: string; onChange: (v: string) => void; disabled: boolean; addLabel: string; placeholder?: string }) {
  // Kept as typed (empty boxes too) while editing; saved without empty lines.
  const [lines, setLines] = React.useState<string[]>(() => {
    const l = value.split("\n").map((x) => x.trim()).filter(Boolean);
    return l.length ? l : [""];
  });
  const set = (next: string[]) => {
    setLines(next);
    onChange(next.map((x) => x.trim()).filter(Boolean).join("\n"));
  };
  return (
    <div className="space-y-2">
      {lines.map((line, i) => (
        <div key={i} className="flex items-center gap-2">
          <span className="w-6 shrink-0 text-right text-xs text-muted-foreground tabular-nums">{i + 1}.</span>
          <Input
            id={i === 0 ? id : `${id}-${i}`}
            className="h-10"
            value={line}
            disabled={disabled}
            placeholder={placeholder}
            onChange={(e) => set(lines.map((x, j) => (j === i ? e.target.value : x)))}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                set([...lines.slice(0, i + 1), "", ...lines.slice(i + 1)]);
                requestAnimationFrame(() => document.getElementById(`${id}-${i + 1}`)?.focus());
              }
            }}
          />
          {!disabled && lines.length > 1 ? (
            <Button type="button" variant="ghost" size="sm" className="text-danger" onClick={() => set(lines.filter((_, j) => j !== i))} aria-label={`${t("common.remove_row")} ${i + 1}`}>
              <Trash2 />
            </Button>
          ) : null}
        </div>
      ))}
      {!disabled ? (
        <Button type="button" variant="outline" size="sm" onClick={() => set([...lines, ""])}>
          <Plus /> {addLabel}
        </Button>
      ) : null}
    </div>
  );
}
