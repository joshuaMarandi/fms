import { notFound } from "next/navigation";
import { PageHeader } from "@/components/shell/page-header";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { SchemaForm } from "@/components/patterns/schema-form";
import { ReminderChip, StatusChip } from "@/components/patterns/status-chip";
import { RecordTitle } from "@/components/modules/record-title";
import { PrintButton } from "@/components/shell/print-frame";
import { CoursesEditor } from "./courses-editor";
import { MandatoryTrainings, type MandatoryRow } from "./mandatory-trainings";
import { DriverHistory, EarlierDocs } from "./driver-history";
import { Reveal } from "@/components/patterns/reveal";
import { OwnerDocuments, type OwnerDocument } from "@/components/patterns/owner-documents";
import { loadDocsByLabel } from "@/lib/data/docs";
import { formatDate } from "@/lib/utils";
import { loadDocs } from "@/lib/data/docs";
import { requirePermission } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { loadOptions } from "@/lib/data/records";
import { loadTrainingCourses } from "@/lib/data/training-courses";
import { t } from "@/i18n";

export default async function DriverPage({ params, searchParams }: PageProps<"/drivers/[id]">) {
  const { id } = await params;
  const sp = await searchParams;
  const tab = typeof sp.tab === "string" ? sp.tab : "personal";
  const session = await requirePermission("drivers.personal", "view");
  const supabase = await createClient();

  const [{ data: driver }, { data: courses }, { data: licence }, { data: osha }, { data: trainings }, options, trainingCourses, { data: otherDocs }] = await Promise.all([
    supabase.from("drivers").select("*").eq("id", id).is("deleted_at", null).maybeSingle(),
    supabase.from("driver_courses").select("*").eq("driver_id", id).not("course", "is", null).is("deleted_at", null).order("date_completed", { ascending: false }),
    supabase.from("driver_licences").select("*").eq("driver_id", id).is("deleted_at", null).order("expiry_date", { ascending: false }),
    supabase.from("driver_osha").select("*").eq("driver_id", id).is("deleted_at", null).order("date_conducted", { ascending: false, nullsFirst: false }),
    supabase
      .from("mandatory_training_courses")
      .select("id, training_id, course, date_completed, refresher_date, trainer, training:mandatory_trainings!inner(driver_id, deleted_at)")
      .eq("training.driver_id", id)
      .is("training.deleted_at", null)
      .is("deleted_at", null)
      .order("date_completed", { ascending: false, nullsFirst: false }),
    loadOptions(["profiles"]),
    loadTrainingCourses(),
    supabase.from("driver_documents").select("id, name, document_number, issue_date, expiry_date, notes, renewed_at, created_at").eq("driver_id", id).is("deleted_at", null).order("name").order("issue_date", { ascending: false, nullsFirst: false }),
  ]);
  if (!driver) notFound();
  const otherDocRows = (otherDocs ?? []) as OwnerDocument[];
  const otherDocFiles = await loadDocs("driver_documents", otherDocRows.map((r) => r.id));
  const d = driver as Record<string, unknown>;
  const extra = { driver_id: id };
  const paths = [`/drivers/${id}`, "/drivers"];
  const courseRows = (courses ?? []) as Record<string, unknown>[];
  // Licence and OSHA: every record (newest first). The form edits the newest one.
  const licenceRows = (licence ?? []) as Record<string, unknown>[];
  const oshaRows = (osha ?? []) as Record<string, unknown>[];
  const currentLicence = licenceRows[0] ?? null;
  const currentOsha = oshaRows[0] ?? null;
  // Each record's own file, plus the matching file from the Documents tab shown on the newest record.
  const [licenceDocs, oshaDocs, driverDocs] = await Promise.all([
    session.can("drivers.licence", "view") ? loadDocs("driver_licences", licenceRows.map((r) => r.id as string)) : Promise.resolve(new Map()),
    session.can("drivers.osha", "view") ? loadDocs("driver_osha", oshaRows.map((r) => r.id as string)) : Promise.resolve(new Map()),
    // Files from the old Documents tab, shown on the tab they belong to.
    loadDocsByLabel("drivers", id, [t("drivers.doc.licence"), t("drivers.doc.osha_report"), t("drivers.doc.course_certificates"), t("drivers.doc.defensive_driving"), t("drivers.doc.medical_report")]),
  ]);
  const fromTab = (key: string) => driverDocs.filter((d) => d.label.toLowerCase() === t(key).toLowerCase());
  // One row per course done (each with its own trainer, date and refresher), opening its training record.
  const mandatoryRows: MandatoryRow[] = ((trainings ?? []) as unknown as { id: string; training_id: string; course: string; date_completed: string | null; refresher_date: string | null; trainer: string | null }[]).map((l) => ({
    id: l.training_id,
    lineId: l.id,
    courses: [l.course],
    trainer: l.trainer,
    date_completed: l.date_completed,
    refresher_date: l.refresher_date,
  }));
  const [courseDocs, mandatoryDocs] = await Promise.all([loadDocs("driver_courses", courseRows.map((c) => c.id as string)), loadDocs("mandatory_trainings", [...new Set(mandatoryRows.map((r) => r.id))])]);

  return (
    <>
      <RecordTitle title={d.full_name as string} />
      <PageHeader
        title={d.full_name as string}
        description={[d.job_title, d.employer, d.phone].filter(Boolean).join(" · ")}
        actions={
          <>
            <PrintButton />
            <StatusChip status={d.is_active ? "active" : "inactive"} />
          </>
        }
      />
      <Tabs defaultValue={tab} className="space-y-4">
        <TabsList className="flex w-full flex-wrap justify-start overflow-x-auto">
          <TabsTrigger value="personal">{t("drivers.tab.personal")}</TabsTrigger>
          {session.can("drivers.training", "view") ? <TabsTrigger value="training">{t("drivers.tab.training")}</TabsTrigger> : null}
          {session.can("drivers.licence", "view") ? <TabsTrigger value="licence">{t("drivers.tab.licence")}</TabsTrigger> : null}
          {session.can("drivers.osha", "view") ? <TabsTrigger value="osha">{t("drivers.tab.osha")}</TabsTrigger> : null}
          <TabsTrigger value="documents">{t("owner_docs.title")}</TabsTrigger>
        </TabsList>

        <TabsContent value="personal">
          {/* Just added as a user with the Driver role: the details open for editing straight away. */}
          {sp.complete && session.can("drivers.personal", "edit") ? <p className="mb-3 rounded-lg border border-warning/30 bg-warning-bg p-3 text-sm font-medium text-warning">{t("drivers.complete_details")}</p> : null}
          <SchemaForm schemaKey="drivers.personal" record={d} options={options} revalidate={paths} readOnly={!session.can("drivers.personal", "edit")} startInEdit={!!sp.complete && session.can("drivers.personal", "edit")} />
        </TabsContent>

        <TabsContent value="documents">
          <OwnerDocuments
            owner={{ table: "driver_documents", column: "driver_id", id, resource: "drivers.personal", bucket: "driver-docs", name: d.full_name as string }}
            rows={otherDocRows}
            docs={Object.fromEntries(otherDocFiles)}
            canAdd={session.can("drivers.personal", "create") || session.can("drivers.personal", "edit")}
            canEdit={session.can("drivers.personal", "edit")}
            canDelete={session.can("drivers.personal", "delete")}
            canExport={session.can("drivers.personal", "export")}
          />
        </TabsContent>

        <TabsContent value="training" className="space-y-6">
          <CoursesEditor
            key={courseRows.map((c) => `${c.id}:${c.updated_at}`).join(",")}
            driverId={id}
            rows={courseRows as { id: string; course: string }[]}
            readOnly={!session.can("drivers.training", "edit") && !session.can("drivers.training", "create")}
            docs={Object.fromEntries(courseDocs)}
            canAttach={session.can("drivers.training", "edit") || session.can("drivers.training", "create")}
          />
          {session.can("expenses.trainings.mandatory", "view") ? (
            <MandatoryTrainings
              driverId={id}
              rows={mandatoryRows}
              docs={mandatoryDocs}
              courses={trainingCourses}
              canAdd={session.can("expenses.trainings.mandatory", "create")}
              exportAs={session.can("expenses.trainings.mandatory", "export") ? d.full_name as string : undefined}
              canAttach={session.can("expenses.trainings.mandatory", "edit") || session.can("expenses.trainings.mandatory", "create")}
            />
          ) : null}
          <EarlierDocs title={t("drivers.earlier_certificates")} docs={[...fromTab("drivers.doc.course_certificates"), ...fromTab("drivers.doc.defensive_driving")]} />
        </TabsContent>

        <TabsContent value="licence">
          <div className="mb-2 flex items-center gap-2 text-sm">
            <span className="font-medium">{t("drivers.expiry_date")}</span>
            <ReminderChip date={(currentLicence?.expiry_date as string) ?? null} />
          </div>
          <SchemaForm key={(currentLicence?.id as string) ?? "new"} schemaKey="drivers.licence" record={currentLicence} extra={extra} revalidate={paths} readOnly={!session.can("drivers.licence", "edit")} fileFallback={{ licence_file: fromTab("drivers.doc.licence") }} />
          {currentLicence && session.can("drivers.licence", "create") ? (
            <div className="mt-4">
              <Reveal label={t("drivers.licence.add")}>
                <SchemaForm schemaKey="drivers.licence" record={null} extra={extra} revalidate={paths} />
              </Reveal>
            </div>
          ) : null}
          <DriverHistory
            title={t("drivers.licence.history")}
            headers={[t("drivers.licence_number"), t("drivers.licence_class"), t("drivers.date_issued"), t("drivers.expiry_date")]}
            docHeader={t("drivers.history.document")}
            exportAs={session.can("drivers.licence", "export") ? { filename: `licence-history-${d.full_name as string}`, subtitle: d.full_name as string } : undefined}
            rows={licenceRows.map((r, i) => ({
              id: r.id as string,
              current: i === 0,
              cells: [(r.licence_number as string) || "—", (r.licence_class as string) || "—", formatDate(r.date_issued as string), <ReminderChip key="exp" date={(r.expiry_date as string) ?? null} showDate />],
              text: [(r.licence_number as string) || "", (r.licence_class as string) || "", formatDate(r.date_issued as string), formatDate(r.expiry_date as string)],
              docs: (licenceDocs.get(r.id as string) ?? []).length ? licenceDocs.get(r.id as string)! : i === 0 ? fromTab("drivers.doc.licence") : [],
              upload: session.can("drivers.licence", "edit") || session.can("drivers.licence", "create") ? { table: "driver_licences", rowId: r.id as string, resource: "drivers.licence", bucket: "driver-docs", label: t("drivers.doc.licence") } : null,
            }))}
          />
        </TabsContent>

        <TabsContent value="osha">
          <div className="mb-2 flex items-center gap-2 text-sm">
            <span className="font-medium">{t("drivers.osha_redo")}</span>
            <ReminderChip date={(currentOsha?.redo_date as string) ?? null} />
          </div>
          <SchemaForm key={(currentOsha?.id as string) ?? "new"} schemaKey="drivers.osha" record={currentOsha} extra={extra} revalidate={paths} readOnly={!session.can("drivers.osha", "edit")} fileFallback={{ report: fromTab("drivers.doc.osha_report") }} />
          {currentOsha && session.can("drivers.osha", "create") ? (
            <div className="mt-4">
              <Reveal label={t("drivers.osha.add")}>
                <SchemaForm schemaKey="drivers.osha" record={null} extra={extra} revalidate={paths} />
              </Reveal>
            </div>
          ) : null}
          <DriverHistory
            title={t("drivers.osha.history")}
            headers={[t("drivers.osha_date"), t("drivers.osha_result"), t("drivers.osha_redo")]}
            docHeader={t("drivers.osha.report")}
            exportAs={session.can("drivers.osha", "export") ? { filename: `osha-history-${d.full_name as string}`, subtitle: d.full_name as string } : undefined}
            rows={oshaRows.map((r, i) => ({
              id: r.id as string,
              current: i === 0,
              cells: [formatDate(r.date_conducted as string), (r.result as string) || "—", <ReminderChip key="redo" date={(r.redo_date as string) ?? null} showDate />],
              text: [formatDate(r.date_conducted as string), (r.result as string) || "", formatDate(r.redo_date as string)],
              docs: (oshaDocs.get(r.id as string) ?? []).length ? oshaDocs.get(r.id as string)! : i === 0 ? fromTab("drivers.doc.osha_report") : [],
              upload: session.can("drivers.osha", "edit") || session.can("drivers.osha", "create") ? { table: "driver_osha", rowId: r.id as string, resource: "drivers.osha", bucket: "driver-docs", label: t("drivers.doc.osha_report"), sensitive: true } : null,
            }))}
          />
          <EarlierDocs title={t("drivers.earlier_medical")} docs={fromTab("drivers.doc.medical_report")} />
        </TabsContent>

      </Tabs>
    </>
  );
}
