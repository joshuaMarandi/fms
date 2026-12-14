"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { FilePlus2, History, Pencil, RefreshCw, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ConfirmDialog } from "@/components/patterns/confirm-dialog";
import { DocButton, type DocRef } from "@/components/patterns/doc-button";
import { ExportMenu } from "@/components/patterns/export-menu";
import { ReminderChip } from "@/components/patterns/status-chip";
import { deleteRecord, saveRecord } from "@/lib/data/records";
import { formatDate, todayISO } from "@/lib/utils";
import { t } from "@/i18n";

/** A document of a vehicle or a driver added with Add document (one row per issue). */
export type OwnerDocument = {
  id: string;
  name: string;
  document_number: string | null;
  issue_date: string | null;
  expiry_date: string | null;
  notes: string | null;
  renewed_at: string | null;
  created_at: string;
};

type Owner = { table: "vehicle_documents" | "driver_documents"; column: "vehicle_id" | "driver_id"; id: string; resource: string; bucket: string; name: string };

/** A date some months after another (yyyy-mm-dd), a day less. */
function plusMonths(date: string, months: number): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(date);
  if (!m || !months) return "";
  return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1 + months, Number(m[3]) - 1)).toISOString().slice(0, 10);
}

/**
 * Other documents of a vehicle or a driver: any paper added with its name, number, issue and expiry
 * date and the file. Each document has a reminder before it runs out; Renew adds its new issue and
 * the earlier one moves to its history.
 */
export function OwnerDocuments({ owner, rows, docs, canAdd, canEdit, canDelete, canExport }: { owner: Owner; rows: OwnerDocument[]; docs: Record<string, DocRef[]>; canAdd: boolean; canEdit: boolean; canDelete: boolean; canExport: boolean }) {
  const router = useRouter();
  const [editing, setEditing] = React.useState<{ doc: OwnerDocument | null; renew: boolean } | null>(null);
  const current = rows.filter((r) => !r.renewed_at);
  const earlier = rows.filter((r) => r.renewed_at);
  const paths = [owner.table === "vehicle_documents" ? `/fleet/${owner.id}` : `/drivers/${owner.id}`];

  async function remove(d: OwnerDocument) {
    const res = await deleteRecord(owner.table, d.id, paths);
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    toast.success(t("common.deleted"));
    router.refresh();
  }

  const columns = [
    { key: "name", header: t("owner_docs.name") },
    { key: "number", header: t("owner_docs.number") },
    { key: "issue", header: t("owner_docs.issue_date") },
    { key: "expiry", header: t("owner_docs.expiry_date") },
    { key: "state", header: t("common.status") },
    { key: "notes", header: t("common.notes") },
  ];
  const exportRows = rows.map((r) => ({
    name: r.name,
    number: r.document_number ?? "",
    issue: formatDate(r.issue_date),
    expiry: r.expiry_date ? formatDate(r.expiry_date) : t("owner_docs.no_expiry"),
    state: r.renewed_at ? t("owner_docs.renewed") : r.expiry_date && r.expiry_date < todayISO() ? t("owner_docs.expired") : t("owner_docs.current"),
    notes: r.notes ?? "",
  }));

  const table = (list: OwnerDocument[], history: boolean) => (
    <div className="overflow-x-auto">
      <table className="w-full min-w-170 text-sm">
        <thead>
          <tr className="border-b text-left text-xs tracking-wide text-muted-foreground uppercase">
            <th className="py-2 pr-3 font-medium">{t("owner_docs.name")}</th>
            <th className="py-2 pr-3 font-medium">{t("owner_docs.number")}</th>
            <th className="py-2 pr-3 font-medium">{t("owner_docs.issue_date")}</th>
            <th className="py-2 pr-3 font-medium">{t("owner_docs.expiry_date")}</th>
            <th className="py-2 pr-3 font-medium">{t("docs.column")}</th>
            <th className="py-2">
              <span className="sr-only">{t("common.actions")}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {list.map((r) => (
            <tr key={r.id} className="border-b align-top last:border-0">
              <td className="py-2.5 pr-3">
                <span className="block font-medium">{r.name}</span>
                {r.notes ? <span className="block text-xs whitespace-pre-line text-muted-foreground">{r.notes}</span> : null}
              </td>
              <td className="py-2.5 pr-3">{r.document_number ?? <span className="text-muted-foreground">—</span>}</td>
              <td className="py-2.5 pr-3 tabular-nums">{formatDate(r.issue_date)}</td>
              <td className="py-2.5 pr-3">
                {history ? (
                  <span className="tabular-nums">{r.expiry_date ? formatDate(r.expiry_date) : "—"}</span>
                ) : r.expiry_date ? (
                  <ReminderChip date={r.expiry_date} showDate />
                ) : (
                  <span className="text-muted-foreground">{t("owner_docs.no_expiry")}</span>
                )}
              </td>
              <td className="py-2.5 pr-3">
                <DocButton
                  docs={docs[r.id] ?? []}
                  compact
                  upload={canEdit || canAdd ? { table: owner.table, rowId: r.id, resource: owner.resource, bucket: owner.bucket, label: r.name, labels: [r.name] } : null}
                />
              </td>
              <td className="py-1.5 text-right whitespace-nowrap">
                {!history && canAdd ? (
                  <Button type="button" variant="ghost" size="sm" onClick={() => setEditing({ doc: r, renew: true })}>
                    <RefreshCw /> {t("owner_docs.renew")}
                  </Button>
                ) : null}
                {canEdit ? (
                  <Button type="button" variant="ghost" size="sm" onClick={() => setEditing({ doc: r, renew: false })} aria-label={`${t("common.edit")} ${r.name}`}>
                    <Pencil />
                  </Button>
                ) : null}
                {canDelete ? (
                  <ConfirmDialog
                    trigger={
                      <Button type="button" variant="ghost" size="sm" className="text-danger" aria-label={`${t("common.delete")} ${r.name}`}>
                        <Trash2 />
                      </Button>
                    }
                    description={t("common.confirm_delete")}
                    destructive
                    confirmLabel={t("common.delete")}
                    onConfirm={() => remove(r)}
                  />
                ) : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );

  return (
    <section className="page-card space-y-4 p-4 md:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold tracking-wide text-muted-foreground uppercase">{t("owner_docs.title")}</h2>
          <p className="mt-1 max-w-3xl text-sm text-muted-foreground">{t("owner_docs.hint")}</p>
        </div>
        <div className="flex items-center gap-2">
          {canExport && rows.length ? <ExportMenu size="sm" columns={columns} rows={exportRows} filename={`documents-${owner.name}`} title={t("owner_docs.title")} subtitle={owner.name} /> : null}
          {canAdd ? (
            <Button type="button" className="h-9" onClick={() => setEditing({ doc: null, renew: false })}>
              <FilePlus2 /> {t("owner_docs.add")}
            </Button>
          ) : null}
        </div>
      </div>
      {current.length ? table(current, false) : <p className="text-sm text-muted-foreground">{t("owner_docs.none")}</p>}
      {earlier.length ? (
        <details className="rounded-lg border p-3">
          <summary className="flex cursor-pointer items-center gap-2 text-sm font-medium">
            <History className="size-4" aria-hidden="true" /> {t("owner_docs.earlier", { count: earlier.length })}
          </summary>
          <div className="mt-3">{table(earlier, true)}</div>
        </details>
      ) : null}
      {editing ? <DocumentDialog key={`${editing.doc?.id ?? "new"}-${editing.renew}`} owner={owner} doc={editing.doc} renew={editing.renew} names={[...new Set(rows.map((r) => r.name))]} paths={paths} onClose={() => setEditing(null)} /> : null}
    </section>
  );
}

function DocumentDialog({ owner, doc, renew, names, paths, onClose }: { owner: Owner; doc: OwnerDocument | null; renew: boolean; names: string[]; paths: string[]; onClose: () => void }) {
  const router = useRouter();
  const editing = doc && !renew ? doc : null;
  const [name, setName] = React.useState(doc?.name ?? "");
  const [number, setNumber] = React.useState(editing?.document_number ?? "");
  const [issue, setIssue] = React.useState(editing?.issue_date ?? (renew ? todayISO() : ""));
  const [expiry, setExpiry] = React.useState(editing?.expiry_date ?? "");
  const [months, setMonths] = React.useState("");
  const [notes, setNotes] = React.useState(editing?.notes ?? "");
  const [busy, setBusy] = React.useState(false);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) {
      toast.error(t("owner_docs.need_name"));
      return;
    }
    if (issue && expiry && expiry < issue) {
      toast.error(t("owner_docs.expiry_before_issue"));
      return;
    }
    setBusy(true);
    const values = { [owner.column]: owner.id, name: name.trim(), document_number: number || null, issue_date: issue || null, expiry_date: expiry || null, notes: notes || null };
    const res = await saveRecord({ table: owner.table, id: editing?.id ?? null, values, revalidate: paths });
    setBusy(false);
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    toast.success(renew ? t("owner_docs.renewed_saved") : t("owner_docs.saved"));
    onClose();
    router.refresh();
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{renew ? t("owner_docs.renew_title", { name: doc?.name ?? "" }) : editing ? t("owner_docs.edit") : t("owner_docs.add")}</DialogTitle>
          <DialogDescription>{renew ? t("owner_docs.renew_hint") : t("owner_docs.dialog_hint")}</DialogDescription>
        </DialogHeader>
        <form onSubmit={save} className="grid gap-3 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label htmlFor="od-name" className="mb-1 block text-sm font-medium">
              {t("owner_docs.name")}
            </label>
            <Input id="od-name" className="h-10" list="od-names" value={name} onChange={(e) => setName(e.target.value)} disabled={renew} placeholder={t("owner_docs.name_placeholder")} />
            <datalist id="od-names">
              {names.map((n) => (
                <option key={n} value={n} />
              ))}
            </datalist>
          </div>
          <div>
            <label htmlFor="od-number" className="mb-1 block text-sm font-medium">
              {t("owner_docs.number")}
            </label>
            <Input id="od-number" className="h-10" value={number} onChange={(e) => setNumber(e.target.value)} />
          </div>
          <div>
            <label htmlFor="od-issue" className="mb-1 block text-sm font-medium">
              {t("owner_docs.issue_date")}
            </label>
            <Input
              id="od-issue"
              className="h-10"
              type="date"
              value={issue}
              onChange={(e) => {
                setIssue(e.target.value);
                if (months && e.target.value) setExpiry(plusMonths(e.target.value, Number(months)));
              }}
            />
          </div>
          <div>
            <label htmlFor="od-months" className="mb-1 block text-sm font-medium">
              {t("owner_docs.valid_months")}
            </label>
            <Input
              id="od-months"
              className="h-10"
              type="number"
              min={1}
              value={months}
              onChange={(e) => {
                setMonths(e.target.value);
                if (issue && Number(e.target.value) > 0) setExpiry(plusMonths(issue, Number(e.target.value)));
              }}
            />
            <p className="mt-1 text-xs text-muted-foreground">{t("owner_docs.valid_months_hint")}</p>
          </div>
          <div>
            <label htmlFor="od-expiry" className="mb-1 block text-sm font-medium">
              {t("owner_docs.expiry_date")}
            </label>
            <Input id="od-expiry" className="h-10" type="date" value={expiry} onChange={(e) => setExpiry(e.target.value)} />
            <p className="mt-1 text-xs text-muted-foreground">{t("owner_docs.expiry_hint")}</p>
          </div>
          <div className="sm:col-span-2">
            <label htmlFor="od-notes" className="mb-1 block text-sm font-medium">
              {t("common.notes")}
            </label>
            <Textarea id="od-notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </div>
          <p className="text-xs text-muted-foreground sm:col-span-2">{t("owner_docs.file_after")}</p>
          <DialogFooter className="sm:col-span-2">
            <Button type="button" variant="outline" onClick={onClose}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? t("common.saving") : t("common.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
