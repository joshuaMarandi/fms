"use client";

import * as React from "react";
import { fileKind, fileMime } from "@/lib/file-kind";
import { Download, Eye, FileText, Plus, Trash2, Upload, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Field, FieldLabel } from "@/components/ui/field";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusChip } from "./status-chip";
import { ConfirmDialog } from "./confirm-dialog";
import { createClient } from "@/lib/supabase/client";
import { usePermissions } from "@/components/permissions/provider";
import { cn, daysUntil, formatDate } from "@/lib/utils";
import type { DocRef } from "./doc-button";
import { t } from "@/i18n";

export type AttachmentRow = {
  id: string;
  label: string;
  file_name: string;
  mime_type: string | null;
  size_bytes: number | null;
  expiry_date: string | null;
  bucket: string;
  path: string;
  created_at: string;
};

type Pending = { key: string; file: File; label: string; expiry: string };

/** Files chosen on a new record, uploaded once the record is saved and has an id. */
export type StagedFiles = { table: string; resource: string; bucket: string; sensitive?: boolean; files: Pending[] };
/** Given by a form for a new record: documents are queued here instead of waiting for the save. */
export const StagedFilesContext = React.createContext<{ stage: (key: string, entry: StagedFiles | null) => void } | null>(null);

/** Uploads files to a record and records them as its attachments. Returns how many went in. */
export async function uploadAttachments({ table, rowId, resource, bucket, sensitive, companyId, files }: StagedFiles & { rowId: string; companyId: string }) {
  const supabase = createClient();
  let ok = 0;
  for (const p of files) {
    const safeName = p.file.name.replace(/[^\w.\-]+/g, "_");
    const path = `${companyId}/${table}/${rowId}/${Date.now()}_${safeName}`;
    const { error: upErr } = await supabase.storage.from(bucket).upload(path, p.file, { contentType: p.file.type || undefined, upsert: false });
    if (upErr) {
      toast.error(`${p.file.name}: ${upErr.message}`);
      continue;
    }
    const { error } = await supabase.from("attachments").insert({
      table_name: table,
      row_id: rowId,
      resource_key: resource,
      bucket,
      path,
      label: p.label.trim(),
      file_name: p.file.name,
      mime_type: p.file.type || null,
      size_bytes: p.file.size,
      expiry_date: p.expiry || null,
      is_sensitive: !!sensitive,
      company_id: companyId,
    });
    if (error) {
      toast.error(`${p.file.name}: ${error.message}`);
      await supabase.storage.from(bucket).remove([path]);
      continue;
    }
    ok++;
  }
  return ok;
}

const MAX_MB = 20;
const OTHER = "__other__";

function formatSize(bytes: number | null) {
  if (!bytes) return "";
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/**
 * Documents for a record.
 * Choose or drop files first; a dialog then asks for each file's document type and expiry date.
 * Clicking a missing document type opens the file picker for exactly that type.
 * Files open inside the app (images and PDFs) by downloading them through the app's own
 * Supabase connection, so they show even when storage links point at an internal address.
 */

export function AttachmentsBox({
  table,
  rowId,
  resource,
  bucket,
  labels,
  multiple = true,
  sensitive,
  readOnly,
  attachMissing,
  className,
  fallback = [],
}: {
  table: string;
  rowId: string | null;
  resource: string;
  bucket: string;
  /** Expected document types; each shows Missing until uploaded */
  labels?: string[];
  multiple?: boolean;
  sensitive?: boolean;
  readOnly?: boolean;
  /** In view mode: still offer Upload on a missing document type (to people who may write). */
  attachMissing?: boolean;
  className?: string;
  /** Files kept elsewhere (for example the Documents tab), shown for a document type this record has no file for. */
  fallback?: DocRef[];
}) {
  const { can, session } = usePermissions();
  const [rows, setRows] = React.useState<AttachmentRow[]>([]);
  const [pending, setPending] = React.useState<Pending[]>([]);
  const [presetLabel, setPresetLabel] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [dragging, setDragging] = React.useState(false);
  const [preview, setPreview] = React.useState<{ row: AttachmentRow; url: string | null; loading: boolean } | null>(null);
  const inputRef = React.useRef<HTMLInputElement>(null);
  // A new record (no id yet) inside a form that queues files: pick them now, they upload on save.
  const staging = React.useContext(StagedFilesContext);
  const stageKey = React.useId();
  const queueing = !rowId && !readOnly && !!staging && can(resource, "create");
  const [queued, setQueued] = React.useState<Pending[]>([]);
  React.useEffect(() => {
    staging?.stage(stageKey, queueing && queued.length ? { table, resource, bucket, sensitive, files: queued } : null);
  }, [staging, stageKey, queueing, queued, table, resource, bucket, sensitive]);
  React.useEffect(() => () => staging?.stage(stageKey, null), [staging, stageKey]);

  const expected = React.useMemo(() => labels ?? [], [labels]);
  const canUpload = queueing || (!readOnly && !!rowId && (can(resource, "edit") || can(resource, "create")));
  const canDelete = !readOnly && can(resource, "delete");
  const canFill = queueing || ((!readOnly || !!attachMissing) && !!rowId && (can(resource, "edit") || can(resource, "create")));

  const fetchRows = React.useCallback(async (): Promise<AttachmentRow[]> => {
    if (!rowId) return [];
    const supabase = createClient();
    const { data } = await supabase
      .from("attachments")
      .select("id, label, file_name, mime_type, size_bytes, expiry_date, bucket, path, created_at")
      .eq("table_name", table)
      .eq("row_id", rowId)
      .is("deleted_at", null)
      .order("created_at", { ascending: false });
    return (data ?? []) as AttachmentRow[];
  }, [table, rowId]);

  const load = React.useCallback(async () => {
    setRows(await fetchRows());
  }, [fetchRows]);

  React.useEffect(() => {
    let active = true;
    fetchRows().then((r) => {
      if (active) setRows(r);
    });
    return () => {
      active = false;
    };
  }, [fetchRows]);

  // Free the in-memory file when the preview closes.
  React.useEffect(() => {
    const url = preview?.url;
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [preview?.url]);

  const uploadedLabels = new Set([...rows.map((r) => r.label), ...queued.map((q) => q.label)]);

  function pick(label: string | null) {
    setPresetLabel(label);
    inputRef.current?.click();
  }

  /** Files chosen or dropped: ask for type and expiry before uploading. */
  function stage(files: FileList | File[]) {
    let list = Array.from(files);
    if (!multiple) list = list.slice(0, 1);
    const tooBig = list.filter((f) => f.size > MAX_MB * 1024 * 1024);
    if (tooBig.length) toast.error(t("attachments.too_large", { mb: MAX_MB }));
    list = list.filter((f) => f.size <= MAX_MB * 1024 * 1024);
    if (!list.length) return;
    const taken = new Set(uploadedLabels);
    setPending(
      list.map((file, i) => {
        let label = presetLabel ?? "";
        if (!label && expected.length) {
          label = expected.find((l) => !taken.has(l)) ?? expected[0]!;
          taken.add(label);
        }
        if (!label) label = file.name.replace(/\.[^.]+$/, "");
        return { key: `${Date.now()}-${i}`, file, label, expiry: "" };
      }),
    );
    setPresetLabel(null);
  }

  async function uploadAll() {
    if (pending.some((p) => !p.label.trim())) {
      toast.error(t("attachments.choose_type"));
      return;
    }
    if (queueing) {
      // A listed document type holds one queued file: a new pick for it replaces the old one.
      setQueued((q) => [...q.filter((x) => !(expected.includes(x.label) && pending.some((p) => p.label === x.label))), ...pending]);
      setPending([]);
      return;
    }
    if (!rowId || !session.companyId) return;
    setBusy(true);
    const ok = await uploadAttachments({ table, rowId, resource, bucket, sensitive, companyId: session.companyId, files: pending });
    setBusy(false);
    if (ok) toast.success(t("attachments.uploaded_count", { count: ok }));
    setPending([]);
    await load();
  }

  async function open(row: AttachmentRow) {
    setPreview({ row, url: null, loading: true });
    const supabase = createClient();
    const { data, error } = await supabase.storage.from(row.bucket).download(row.path);
    if (error || !data) {
      setPreview(null);
      toast.error(error?.message ?? t("attachments.open_failed"));
      return;
    }
    // The right type for the browser (a PDF stored without its type still opens as a PDF).
    const type = fileMime(row.mime_type, row.file_name);
    const blob = type && data.type !== type ? new Blob([data], { type }) : data;
    setPreview({ row, url: URL.createObjectURL(blob), loading: false });
  }

  async function download(row: AttachmentRow) {
    const supabase = createClient();
    const { data, error } = await supabase.storage.from(row.bucket).download(row.path);
    if (error || !data) {
      toast.error(error?.message ?? t("attachments.open_failed"));
      return;
    }
    const url = URL.createObjectURL(data);
    const a = document.createElement("a");
    a.href = url;
    a.download = row.file_name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function remove(row: AttachmentRow) {
    const supabase = createClient();
    const { error } = await supabase.from("attachments").delete().eq("id", row.id);
    if (error) {
      toast.error(error.message);
      return;
    }
    await supabase.storage.from(row.bucket).remove([row.path]);
    toast.success(t("common.deleted"));
    await load();
  }


  return (
    <div className={cn("space-y-3", className)}>
      <input
        ref={inputRef}
        type="file"
        className="sr-only"
        tabIndex={-1}
        multiple={multiple && !presetLabel}
        accept="image/*,application/pdf,.doc,.docx,.xls,.xlsx"
        onChange={(e) => {
          if (e.target.files?.length) stage(e.target.files);
          e.target.value = "";
        }}
      />

      {expected.length > 0 ? (
        <ul className="grid gap-2 sm:grid-cols-2">
          {expected.map((l) => {
            const own = rows.find((r) => r.label === l);
            const waiting = own ? undefined : queued.find((q) => q.label === l);
            if (waiting) {
              return (
                <li key={l} className="flex min-h-12 items-center gap-2 rounded-lg border px-3 py-2 text-sm">
                  <span className="min-w-0 flex-1 truncate">
                    {l}
                    <span className="block truncate text-xs text-muted-foreground">{waiting.file.name}</span>
                  </span>
                  <StatusChip status="ready" tone="info" label={t("attachments.ready")} />
                  <Button type="button" variant="ghost" size="icon" className="size-9" onClick={() => setQueued((q) => q.filter((x) => x.key !== waiting.key))} aria-label={`${t("attachments.remove")}: ${l}`}>
                    <X />
                  </Button>
                </li>
              );
            }
            const other = own ? undefined : fallback.find((d) => d.label.toLowerCase() === l.toLowerCase());
            const row: AttachmentRow | undefined = own ?? (other ? { id: other.id, label: other.label, file_name: other.file_name, mime_type: other.mime_type, size_bytes: null, expiry_date: other.expiry_date ?? null, bucket: other.bucket, path: other.path, created_at: "" } : undefined);
            const expired = row?.expiry_date ? (daysUntil(row.expiry_date) ?? 0) < 0 : false;
            return (
              <li key={l} className="flex min-h-12 items-center gap-2 rounded-lg border px-3 py-2 text-sm">
                <span className="min-w-0 flex-1 truncate">
                  {l}
                  {other ? <span className="block text-xs text-muted-foreground">{t("attachments.from_documents")}</span> : null}
                </span>
                <StatusChip status={row ? (expired ? "expired" : "uploaded") : "missing"} />
                {row ? (
                  <Button type="button" variant="ghost" size="icon" className="size-9" onClick={() => open(row)} aria-label={`${t("attachments.preview")}: ${l}`}>
                    <Eye />
                  </Button>
                ) : canFill ? (
                  <Button type="button" variant="outline" size="sm" onClick={() => pick(l)}>
                    <Plus /> {t("common.upload")}
                  </Button>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}

      {canUpload ? (
        <div
          role="button"
          tabIndex={0}
          aria-label={t("attachments.drop")}
          onClick={() => pick(null)}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") pick(null);
          }}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            if (e.dataTransfer.files.length) stage(e.dataTransfer.files);
          }}
          className={cn(
            "flex min-h-22 cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border-2 border-dashed p-4 text-center text-sm text-muted-foreground",
            dragging ? "border-primary bg-primary/5" : "border-border hover:bg-muted/40",
          )}
        >
          <Upload className="size-5" aria-hidden="true" />
          <span className="font-medium text-foreground">{busy ? t("attachments.uploading") : t("attachments.drop")}</span>
          <span className="text-xs">{t("attachments.drop_hint", { mb: MAX_MB })}</span>
        </div>
      ) : !rowId && !readOnly ? (
        <p className="rounded-lg border border-dashed p-3 text-sm text-muted-foreground">{t("attachments.save_first")}</p>
      ) : null}

      {/* Files queued on a new record that are not one of the listed document types */}
      {queued.some((q) => !expected.includes(q.label)) ? (
        <ul className="divide-y rounded-lg border">
          {queued
            .filter((q) => !expected.includes(q.label))
            .map((q) => (
              <li key={q.key} className="flex items-center gap-3 p-3 text-sm">
                <FileText className="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{q.label}</span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {q.file.name} · {formatSize(q.file.size)}
                  </span>
                </span>
                <StatusChip status="ready" tone="info" label={t("attachments.ready")} />
                <Button type="button" variant="ghost" size="icon" className="size-9" onClick={() => setQueued((all) => all.filter((x) => x.key !== q.key))} aria-label={t("attachments.remove")}>
                  <X />
                </Button>
              </li>
            ))}
        </ul>
      ) : null}
      {queued.length ? <p className="text-xs text-muted-foreground">{t("attachments.upload_on_save")}</p> : null}

      {rows.length === 0 ? (
        expected.length === 0 && !queued.length ? <p className="text-sm text-muted-foreground">{t("attachments.no_files")}</p> : null
      ) : (
        <ul className="divide-y rounded-lg border">
          {rows.map((r) => {
            const expired = r.expiry_date ? (daysUntil(r.expiry_date) ?? 0) < 0 : false;
            return (
              <li key={r.id} className="flex items-center gap-3 p-3 text-sm">
                <button type="button" onClick={() => open(r)} className="flex min-w-0 flex-1 items-center gap-3 text-left">
                  <FileText className="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{r.label}</span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {r.file_name} · {formatSize(r.size_bytes)} · {formatDate(r.created_at)}
                      {r.expiry_date ? ` · ${t("attachments.expiry")}: ${formatDate(r.expiry_date)}` : ""}
                    </span>
                  </span>
                </button>
                <StatusChip status={expired ? "expired" : "uploaded"} />
                <Button type="button" variant="ghost" size="icon" className="size-9" onClick={() => download(r)} aria-label={t("common.download")}>
                  <Download />
                </Button>
                {canDelete ? (
                  <ConfirmDialog
                    trigger={
                      <Button type="button" variant="ghost" size="icon" className="size-9 text-danger" aria-label={t("attachments.remove")}>
                        <Trash2 />
                      </Button>
                    }
                    description={t("common.confirm_delete")}
                    destructive
                    confirmLabel={t("common.delete")}
                    onConfirm={() => remove(r)}
                  />
                ) : null}
              </li>
            );
          })}
        </ul>
      )}

      {/* Step 2: type and expiry for each chosen file */}
      <Dialog open={pending.length > 0} onOpenChange={(o) => !o && !busy && setPending([])}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{pending.length === 1 ? t("attachments.confirm_title_one") : t("attachments.confirm_title", { count: pending.length })}</DialogTitle>
            <DialogDescription>{t("attachments.confirm_description")}</DialogDescription>
          </DialogHeader>
          <div className="max-h-[55vh] space-y-4 overflow-y-auto">
            {pending.map((p, i) => {
              const isOther = expected.length > 0 && !expected.includes(p.label);
              const update = (patch: Partial<Pending>) => setPending((all) => all.map((x, j) => (j === i ? { ...x, ...patch } : x)));
              return (
                <div key={p.key} className="space-y-3 rounded-lg border p-3">
                  <p className="flex items-center gap-2 text-sm font-medium">
                    <FileText className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                    <span className="truncate">{p.file.name}</span>
                    <span className="ml-auto shrink-0 text-xs font-normal text-muted-foreground">{formatSize(p.file.size)}</span>
                  </p>
                  <Field>
                    <FieldLabel htmlFor={`att-type-${p.key}`}>{t("attachments.label")}</FieldLabel>
                    {expected.length > 0 ? (
                      <Select value={isOther ? OTHER : p.label} onValueChange={(v) => update({ label: v === OTHER ? "" : (v ?? "") })}>
                        <SelectTrigger id={`att-type-${p.key}`} className="h-10 w-full">
                          <SelectValue placeholder={t("attachments.choose_type")} />
                        </SelectTrigger>
                        <SelectContent>
                          {expected.map((l) => (
                            <SelectItem key={l} value={l}>
                              {l}
                              {uploadedLabels.has(l) ? ` (${t("attachments.replace_hint")})` : ""}
                            </SelectItem>
                          ))}
                          <SelectItem value={OTHER}>{t("common.other")}</SelectItem>
                        </SelectContent>
                      </Select>
                    ) : null}
                    {expected.length === 0 || isOther ? (
                      <Input id={expected.length ? undefined : `att-type-${p.key}`} className="h-10" value={p.label} placeholder={t("attachments.type_placeholder")} onChange={(e) => update({ label: e.target.value })} />
                    ) : null}
                  </Field>
                  <Field>
                    <FieldLabel htmlFor={`att-exp-${p.key}`}>
                      {t("attachments.expiry")} <span className="font-normal text-muted-foreground">({t("common.optional")})</span>
                    </FieldLabel>
                    <Input id={`att-exp-${p.key}`} type="date" className="h-10" value={p.expiry} onChange={(e) => update({ expiry: e.target.value })} />
                  </Field>
                </div>
              );
            })}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setPending([])} disabled={busy}>
              {t("common.cancel")}
            </Button>
            <Button type="button" onClick={uploadAll} disabled={busy}>
              <Upload /> {busy ? t("attachments.uploading") : queueing ? t("attachments.add_files") : t("common.upload")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Viewer */}
      <Dialog open={!!preview} onOpenChange={(o) => !o && setPreview(null)}>
        <DialogContent className="flex h-[94vh] w-[96vw] max-w-[96vw] flex-col gap-3 p-4 sm:max-w-[min(96vw,1200px)] sm:p-5">
          <DialogHeader>
            <DialogTitle className="truncate pr-8">{preview?.row.label}</DialogTitle>
            <DialogDescription className="truncate">{preview?.row.file_name}</DialogDescription>
          </DialogHeader>
          {preview?.loading ? (
            <Skeleton className="min-h-0 w-full flex-1" />
          ) : preview?.url ? (
            fileKind(preview.row.mime_type, preview.row.file_name) === "image" ? (
              <div className="min-h-0 flex-1 overflow-auto rounded border bg-muted/30">
                {/* eslint-disable-next-line @next/next/no-img-element -- in-memory blob, not optimisable */}
                <img src={preview.url} alt={preview.row.label} className="block h-auto w-full" />
              </div>
            ) : fileKind(preview.row.mime_type, preview.row.file_name) === "pdf" ? (
              // A frame, not <object>: the site's security rules block <object> (object-src 'none').
              <iframe src={preview.url} title={preview.row.label} className="min-h-0 w-full flex-1 rounded border bg-white" />
            ) : (
              <p className="rounded-lg bg-muted/50 p-6 text-center text-sm text-muted-foreground">{t("attachments.no_inline_preview")}</p>
            )
          ) : null}
          {preview && !preview.loading ? (
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => download(preview.row)}>
                <Download /> {t("common.download")}
              </Button>
              {preview.url ? (
                <Button type="button" asChild>
                  <a href={preview.url} target="_blank" rel="noreferrer">
                    {t("attachments.open")}
                  </a>
                </Button>
              ) : null}
            </DialogFooter>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}
