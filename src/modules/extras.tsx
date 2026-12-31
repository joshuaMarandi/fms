import Link from "next/link";
import { Pencil, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ReminderChip, StatusChip } from "@/components/patterns/status-chip";
import { SignatureSummary, type SignatureValue } from "@/components/patterns/signature-field";
import { JmpReviewPanel, type JmpReview } from "@/components/modules/jmp-review-panel";
import { AttachmentsBox } from "@/components/patterns/attachments-box";
import type { DocRef } from "@/components/patterns/doc-button";
import { WorkOrderEmail } from "@/components/modules/work-order-email";
import { TravelNotify } from "@/components/modules/travel-notify";
import { ViewAllDialog } from "@/components/modules/view-all-dialog";
import { RecordHistoryDialog } from "@/components/modules/record-history-dialog";
import { PettyCashHodVerify } from "@/components/modules/petty-cash-hod-verify";
import { ExportMenu } from "@/components/patterns/export-menu";
import { DocButton } from "@/components/patterns/doc-button";
import { ToolboxCoverage, type CoverageTopic } from "@/components/modules/toolbox-coverage";
import { PostCrashResponse, type PcrStepRow } from "@/components/modules/post-crash-response";
import { TrainingMatrix, type MatrixDriver, type MatrixPlan } from "@/components/modules/training-matrix";
import { isRequired, needFor } from "@/lib/training-matrix";
import { loadTrainingCourses } from "@/lib/data/training-courses";

/** A course line of a driver's trainings, with its training from the company's list. */
type CourseLine = { id: string; training_id: string; course: string; trainer: string | null; date_completed: string | null; refresher_date: string | null; course_type?: { name: string; certificate: string | null } | null };
const lineCourse = (x: CourseLine) => x.course_type?.name ?? t(`expenses.trainings.course.${x.course}`);
const lineCertificate = (x: CourseLine) => x.course_type?.certificate ?? t(`expenses.trainings.doc.cert.${x.course}`);
import { toolboxCounts } from "@/modules/expenses";
import { HubSummary } from "@/components/hub/vehicle-hub";
import { loadDocs } from "@/lib/data/docs";
import { SummaryDates } from "@/components/hub/daily-use-hub";
import { ViewAllMenu } from "@/components/hub/view-all-menu";
import { rangeFromParams } from "@/lib/date-range";
import { getSession } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import type { LoadedOptions } from "@/lib/data/records";
import { daysFromNowISO, formatDate, formatNumber, formatTzs, todayISO } from "@/lib/utils";
import { t } from "@/i18n";

/** Below this balance in hand (TZS) the HOD verifies the list of a petty cash's transactions (as in the database). */
const PETTY_CASH_HOD_THRESHOLD = 30000;

/** Total topics and subtopics, and how many of each are covered. */
function toolboxTiles(c: { topics: number; topicsCovered: number; subtopics: number; subtopicsCovered: number }) {
  const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : "—");
  return [
    { label: t("toolbox.tile.topics"), value: formatNumber(c.topics) },
    { label: t("toolbox.tile.subtopics"), value: formatNumber(c.subtopics) },
    { label: t("toolbox.tile.topics_covered"), value: formatNumber(c.topicsCovered), sub: pct(c.topicsCovered, c.topics), tone: c.topicsCovered < c.topics ? ("warning" as const) : undefined },
    { label: t("toolbox.tile.subtopics_covered"), value: formatNumber(c.subtopicsCovered), sub: pct(c.subtopicsCovered, c.subtopics), tone: c.subtopicsCovered < c.subtopics ? ("warning" as const) : undefined },
  ];
}

/** The travellers' emails or phones, comma separated (null when none has one). */
function contactsOf(record: Record<string, unknown>, key: "email" | "phone"): string | null {
  const list = Array.isArray(record.traveller_list) ? (record.traveller_list as Record<string, unknown>[]) : [];
  const values = list.map((r) => String(r[key] ?? "").trim()).filter(Boolean);
  return values.length ? values.join(", ") : null;
}

/**
 * Data added to a loaded record on the server. incident_vehicle_docs: the documents of each vehicle
 * involved. Our vehicles: the registration card and insurance policy from the fleet, and the licence of
 * our driver (from the driver record, or attached to the incident when the driver is not in our
 * records). Another road user's vehicle: its registration card and insurance policy, attached on it.
 */
export async function enrichRecord(name: string, record: Record<string, unknown>) {
  if (name !== "incident_vehicle_docs") return;
  const rows = Array.isArray(record.vehicles) ? (record.vehicles as Record<string, unknown>[]) : [];
  if (rows.length === 0) return;
  const supabase = await createClient();
  const REG = t("fleet.doc.registration");
  const INS = t("fleet.doc.insurance_policy");
  const LIC = t("drivers.doc.licence");
  const is = (label: string) => (d: DocRef) => d.label.trim().toLowerCase() === label.toLowerCase();

  const fleetIds = [...new Set(rows.filter((r) => r.vehicle_source !== "other" && r.vehicle_id).map((r) => r.vehicle_id as string))];
  const otherIds = rows.filter((r) => r.vehicle_source === "other" && r.id).map((r) => r.id as string);
  const driverId = record.driver_source !== "other" ? ((record.driver_id as string | null) ?? null) : null;

  const [{ data: insurance }, { data: licences }] = await Promise.all([
    fleetIds.length ? supabase.from("vehicle_insurance").select("id, vehicle_id, end_date").in("vehicle_id", fleetIds).is("deleted_at", null).order("end_date", { ascending: false, nullsFirst: false }) : Promise.resolve({ data: [] }),
    driverId ? supabase.from("driver_licences").select("id, expiry_date").eq("driver_id", driverId).is("deleted_at", null).order("expiry_date", { ascending: false, nullsFirst: false }) : Promise.resolve({ data: [] }),
  ]);
  const insRows = (insurance ?? []) as { id: string; vehicle_id: string }[];
  const licRows = (licences ?? []) as { id: string }[];
  const [vehicleDocs, insDocs, licDocs, incidentDocs, otherDocs] = await Promise.all([
    loadDocs("vehicles", fleetIds),
    loadDocs("vehicle_insurance", insRows.map((x) => x.id)),
    loadDocs("driver_licences", licRows.map((x) => x.id)),
    driverId ? Promise.resolve(new Map<string, DocRef[]>()) : loadDocs("incidents", [record.id as string]),
    loadDocs("incident_vehicles", otherIds),
  ]);
  // The newest insurance (and licence) that has its document.
  const policyOf = (vehicleId: string) => {
    for (const ins of insRows.filter((x) => x.vehicle_id === vehicleId)) {
      const d = (insDocs.get(ins.id) ?? []).find(is(INS)) ?? (insDocs.get(ins.id) ?? [])[0];
      if (d) return d;
    }
    return (vehicleDocs.get(vehicleId) ?? []).find(is(INS)) ?? null;
  };
  let licence: DocRef | null = null;
  for (const l of licRows) {
    licence = (licDocs.get(l.id) ?? [])[0] ?? null;
    if (licence) break;
  }
  if (!driverId) licence = (incidentDocs.get(record.id as string) ?? []).find(is(LIC)) ?? null;

  for (const r of rows) {
    if (r.vehicle_source === "other") {
      const own = otherDocs.get(r.id as string) ?? [];
      const reg = own.find(is(REG));
      const ins = own.find(is(INS));
      r._docs = own;
      r._missing = [...(reg ? [] : [REG]), ...(ins ? [] : [INS])];
      r._upload = { table: "incident_vehicles", rowId: r.id, resource: "expenses.safety.incidents", bucket: "incident-files" };
    } else {
      const vid = (r.vehicle_id as string | null) ?? "";
      const reg = (vehicleDocs.get(vid) ?? []).find(is(REG)) ?? null;
      const ins = vid ? policyOf(vid) : null;
      r._docs = [reg, ins, licence].filter((d): d is DocRef => !!d);
      r._missing = [...(reg ? [] : [REG]), ...(ins ? [] : [INS]), ...(licence ? [] : [LIC])];
      r._upload = null;
    }
  }
}

/** Custom blocks rendered under a record form. */
export async function DetailExtra({ name, record, peek = false }: { name: string; record: Record<string, unknown>; options: LoadedOptions; /** Shown inside a pop-up of an earlier record: no actions. */ peek?: boolean }) {
  const session = await getSession();
  if (!session) return null;
  const supabase = await createClient();

  switch (name) {
    case "outstation_driver": {
      // A button opening this driver's allowances in the dates chosen on the list (changeable in the pop-up).
      const driverId = record.driver_id as string | null;
      if (!driverId) return null;
      const { data } = await supabase
        .from("outstation_requests")
        .select("id, date_from, date_to, location, total_days, allowance_tzs, other_total_tzs, total_cost_tzs, status, driver:drivers(full_name)")
        .eq("driver_id", driverId)
        .is("deleted_at", null)
        .order("date_from", { ascending: false })
        .limit(1000);
      const raw = (data ?? []) as unknown as { id: string; date_from: string; date_to: string; location: string | null; total_days: number | null; allowance_tzs: number | null; other_total_tzs: number | null; total_cost_tzs: number | null; status: string; driver: { full_name: string } | null }[];
      const driverName = raw[0]?.driver?.full_name;
      return (
        <RecordHistoryDialog
          label={t("admin.outstation.view_all_driver")}
          exportName={session.can("expenses.admin.outstation", "export") ? "outstation-allowances" : undefined}
          title={driverName ? t("admin.outstation.driver_allowances_of", { name: driverName }) : t("admin.outstation.driver_allowances")}
          description={t("history.hint")}
          currentId={record.id as string}
          dateKey="date_from"
          sumKey="total_cost_tzs"
          sumLabel={t("admin.outstation.tile.total_cost")}
          countedStatuses={["submitted", "approved", "completed"]}
          searchKeys={["location", "status"]}
          rows={raw.map((r) => ({ id: r.id, href: r.id === record.id ? `/administration/outstation/${r.id}` : `/peek/expenses.admin.outstation/${r.id}`, date_from: r.date_from, date_to: r.date_to, location: r.location ?? "", total_days: r.total_days, allowance_tzs: r.allowance_tzs, other_total_tzs: r.other_total_tzs, total_cost_tzs: r.total_cost_tzs, status: r.status }))}
          columns={[
            { key: "date_from", label: t("admin.outstation.date_from"), kind: "date" },
            { key: "date_to", label: t("admin.outstation.date_to"), kind: "date" },
            { key: "location", label: t("admin.outstation.location") },
            { key: "total_days", label: t("admin.outstation.total_days"), kind: "number" },
            { key: "allowance_tzs", label: t("admin.outstation.tile.allowance"), kind: "tzs" },
            { key: "other_total_tzs", label: t("admin.outstation.tile.other"), kind: "tzs" },
            { key: "status", label: t("common.status"), kind: "status" },
            { key: "total_cost_tzs", label: t("admin.outstation.total_cost"), kind: "tzs" },
          ]}
        />
      );
    }
    case "wash_vehicle": {
      // A button opening this vehicle's washes in the dates chosen on the list (changeable in the pop-up).
      const vehicleId = record.vehicle_id as string | null;
      if (!vehicleId) return null;
      const { data } = await supabase
        .from("wash_requests")
        .select("id, request_date, created_at, odometer_km, category_names, service_provider, cost_tzs, status, driver:drivers(full_name), vehicle:vehicles(registration)")
        .eq("vehicle_id", vehicleId)
        .is("deleted_at", null)
        .order("request_date", { ascending: false })
        // Several washes on one day: the newest saved first.
        .order("created_at", { ascending: false })
        .limit(1000);
      const raw = (data ?? []) as unknown as { id: string; request_date: string; created_at: string; odometer_km: number | null; category_names: string[] | null; service_provider: string | null; cost_tzs: number | null; status: string; driver: { full_name: string } | null; vehicle: { registration: string } | null }[];
      const reg = raw[0]?.vehicle?.registration ?? "";
      return (
        <RecordHistoryDialog
          label={t("expenses.washing.view_all_vehicle")}
          exportName={session.can("expenses.washing", "export") ? "wash-history" : undefined}
          title={reg ? t("expenses.washing.vehicle_washes_of", { registration: reg }) : t("expenses.washing.vehicle_washes")}
          description={t("history.hint")}
          currentId={record.id as string}
          dateKey="request_date"
          sumKey="cost_tzs"
          sumLabel={t("expenses.washing.tile.total_cost")}
          countedStatuses={["approved", "completed"]}
          searchKeys={["driver", "categories", "service_provider", "status"]}
          rows={raw.map((r) => ({ id: r.id, href: r.id === record.id ? `/expenses/washing/${r.id}` : `/peek/expenses.washing/${r.id}`, request_date: r.request_date, created_at: r.created_at, driver: r.driver?.full_name ?? "", odometer_km: r.odometer_km, categories: (r.category_names ?? []).join(", "), service_provider: r.service_provider ?? "", cost_tzs: r.cost_tzs, status: r.status }))}
          columns={[
            { key: "request_date", label: t("common.date"), kind: "date" },
            { key: "created_at", label: t("history.saved_at"), kind: "datetime" },
            { key: "driver", label: t("inspections.driver_name") },
            { key: "odometer_km", label: t("expenses.maintenance.odometer"), kind: "km" },
            { key: "categories", label: t("expenses.washing.category") },
            { key: "service_provider", label: t("expenses.washing.provider") },
            { key: "status", label: t("common.status"), kind: "status" },
            { key: "cost_tzs", label: t("expenses.washing.cost"), kind: "tzs" },
          ]}
        />
      );
    }
    case "tyre_vehicle": {
      // A button opening this vehicle's tyre requests in the dates chosen on the list (changeable in the pop-up).
      const vehicleId = record.vehicle_id as string | null;
      if (!vehicleId) return null;
      const { data } = await supabase
        .from("tyre_requests")
        .select("id, request_date, odometer_km, tyre_size, tyre_make, tyre_brand, quantity, total_cost_tzs, status, driver:drivers(full_name), vehicle:vehicles(registration)")
        .eq("vehicle_id", vehicleId)
        .is("deleted_at", null)
        .order("request_date", { ascending: false })
        .limit(1000);
      const raw = (data ?? []) as unknown as { id: string; request_date: string; odometer_km: number | null; tyre_size: string | null; tyre_make: string | null; tyre_brand: string | null; quantity: number | null; total_cost_tzs: number | null; status: string; driver: { full_name: string } | null; vehicle: { registration: string } | null }[];
      const reg = raw[0]?.vehicle?.registration ?? "";
      return (
        <RecordHistoryDialog
          label={t("expenses.tyres.view_all_vehicle")}
          exportName={session.can("expenses.tyres", "export") ? "tyre-history" : undefined}
          title={reg ? t("expenses.tyres.vehicle_requests_of", { registration: reg }) : t("expenses.tyres.vehicle_requests")}
          description={t("history.hint")}
          currentId={record.id as string}
          dateKey="request_date"
          sumKey="total_cost_tzs"
          sumLabel={t("expenses.tyres.tile.total_cost")}
          countedStatuses={["approved", "completed"]}
          searchKeys={["driver", "tyre_size", "make", "status"]}
          rows={raw.map((r) => ({ id: r.id, href: r.id === record.id ? `/expenses/tyres/${r.id}` : `/peek/expenses.tyres/${r.id}`, request_date: r.request_date, driver: r.driver?.full_name ?? "", odometer_km: r.odometer_km, tyre_size: r.tyre_size ?? "", make: [r.tyre_make, r.tyre_brand].filter(Boolean).join(" "), quantity: r.quantity, total_cost_tzs: r.total_cost_tzs, status: r.status }))}
          columns={[
            { key: "request_date", label: t("expenses.tyres.request_date"), kind: "date" },
            { key: "driver", label: t("inspections.driver_name") },
            { key: "odometer_km", label: t("expenses.tyres.odometer"), kind: "km" },
            { key: "tyre_size", label: t("expenses.tyres.size") },
            { key: "make", label: t("expenses.tyres.make") },
            { key: "quantity", label: t("expenses.tyres.quantity"), kind: "number" },
            { key: "status", label: t("common.status"), kind: "status" },
            { key: "total_cost_tzs", label: t("expenses.tyres.total"), kind: "tzs" },
          ]}
        />
      );
    }
    case "misc_vehicle": {
      // A button opening this vehicle's miscellaneous expenses in the dates chosen on the list.
      const vehicleId = record.vehicle_id as string | null;
      if (!vehicleId) return null;
      const { data } = await supabase
        .from("misc_expenses")
        .select("id, expense_date, description, source, petty_cash_owner, quantity, unit, unit_price_tzs, amount_tzs, supplier, vehicle:vehicles(registration)")
        .eq("vehicle_id", vehicleId)
        .is("deleted_at", null)
        .order("expense_date", { ascending: false })
        .limit(1000);
      const raw = (data ?? []) as unknown as { id: string; expense_date: string; description: string | null; source: string | null; petty_cash_owner: string | null; quantity: number | null; unit: string | null; unit_price_tzs: number | null; amount_tzs: number | null; supplier: string | null; vehicle: { registration: string } | null }[];
      const reg = raw[0]?.vehicle?.registration ?? "";
      return (
        <RecordHistoryDialog
          label={t("expenses.misc.view_all_vehicle")}
          exportName={session.can("expenses.misc", "export") ? "misc-history" : undefined}
          title={reg ? t("expenses.misc.vehicle_expenses_of", { registration: reg }) : t("expenses.misc.vehicle_expenses")}
          description={t("history.hint")}
          currentId={record.id as string}
          dateKey="expense_date"
          sumKey="amount_tzs"
          sumLabel={t("expenses.misc.amount")}
          searchKeys={["description", "supplier", "source_label", "petty_cash_owner"]}
          rows={raw.map((r) => ({ id: r.id, href: r.id === record.id ? `/expenses/misc/${r.id}` : `/peek/expenses.misc/${r.id}`, expense_date: r.expense_date, description: r.description ?? "", source_label: r.source ? t(`expenses.misc.source.${r.source}`) : "", petty_cash_owner: r.petty_cash_owner ?? "", supplier: r.supplier ?? "", quantity: r.quantity, unit: r.unit ?? "", unit_price_tzs: r.unit_price_tzs, amount_tzs: r.amount_tzs }))}
          columns={[
            { key: "expense_date", label: t("common.date"), kind: "date" },
            { key: "description", label: t("expenses.misc.description_field") },
            { key: "source_label", label: t("expenses.misc.source") },
            { key: "petty_cash_owner", label: t("expenses.misc.petty_cash_owner") },
            { key: "supplier", label: t("expenses.misc.supplier") },
            { key: "quantity", label: t("expenses.misc.quantity"), kind: "number" },
            { key: "unit", label: t("expenses.misc.unit") },
            { key: "unit_price_tzs", label: t("expenses.misc.unit_price"), kind: "tzs" },
            { key: "amount_tzs", label: t("expenses.misc.amount"), kind: "tzs" },
          ]}
        />
      );
    }
    case "incident_vehicle_history": {
      // Earlier (and later) incidents of the company vehicles in this one, each opened in a pop-up.
      const involved = (Array.isArray(record.vehicles) ? (record.vehicles as { vehicle_source?: string; vehicle_id?: string | null }[]) : [])
        .filter((v) => v.vehicle_source !== "other" && v.vehicle_id)
        .map((v) => v.vehicle_id as string);
      if (!involved.length) return null;
      const { data } = await supabase
        .from("incident_vehicles")
        .select("vehicle_id, vehicle:vehicles(registration), incident:incidents!inner(id, occurred_at, status, closed_at, incident_type, crash_category, region, district, road_name, injuries_count, fatalities_count, deleted_at)")
        .in("vehicle_id", [...new Set(involved)])
        .neq("incident_id", record.id as string)
        .is("deleted_at", null)
        .is("incident.deleted_at", null)
        .limit(500);
      type Past = { vehicle_id: string; vehicle: { registration: string } | null; incident: { id: string; occurred_at: string; status: string; closed_at: string | null; incident_type: string; crash_category: string | null; region: string | null; district: string | null; road_name: string | null; injuries_count: number | null; fatalities_count: number | null } };
      const rows = ((data ?? []) as unknown as Past[]).sort((a, b) => b.incident.occurred_at.localeCompare(a.incident.occurred_at));
      return (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t("expenses.safety.vehicle_history")}</CardTitle>
            <CardDescription>{t("expenses.safety.vehicle_history_hint")}</CardDescription>
          </CardHeader>
          <CardContent className="overflow-x-auto">
            {rows.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("expenses.safety.vehicle_history_none")}</p>
            ) : (
              <table className="w-full min-w-160 text-sm">
                <thead className="text-left text-xs text-muted-foreground">
                  <tr>
                    <th className="py-1 pr-3">{t("expenses.safety.occurred_at")}</th>
                    <th className="py-1 pr-3">{t("expenses.safety.vehicle_involved")}</th>
                    <th className="py-1 pr-3">{t("expenses.safety.location")}</th>
                    <th className="py-1 pr-3">{t("expenses.safety.crash_category")}</th>
                    <th className="py-1 pr-3 text-right">{t("expenses.safety.injuries")}</th>
                    <th className="py-1 pr-3 text-right">{t("expenses.safety.fatalities")}</th>
                    <th className="py-1">{t("common.status")}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={`${r.incident.id}-${r.vehicle_id}`} className="border-t">
                      <td className="py-1.5 pr-3">
                        <Link href={`/peek/expenses.safety.incidents/${r.incident.id}`} scroll={false} className="font-medium hover:underline">
                          {formatDate(r.incident.occurred_at, true)}
                        </Link>
                      </td>
                      <td className="py-1.5 pr-3">{r.vehicle?.registration ?? ""}</td>
                      <td className="py-1.5 pr-3">{[r.incident.road_name, r.incident.district, r.incident.region].filter(Boolean).join(", ")}</td>
                      <td className="py-1.5 pr-3">
                        {r.incident.incident_type === "near_miss" ? t("expenses.safety.type.near_miss") : r.incident.crash_category ? t(`expenses.safety.category.${r.incident.crash_category}`) : t("expenses.safety.category.not_set")}
                      </td>
                      <td className="py-1.5 pr-3 text-right tabular-nums">{r.incident.injuries_count ?? 0}</td>
                      <td className="py-1.5 pr-3 text-right tabular-nums">{r.incident.fatalities_count ?? 0}</td>
                      <td className="py-1.5">
                        <StatusChip status={r.incident.status} />
                        {r.incident.status === "closed" && r.incident.closed_at ? <span className="ml-1 text-xs text-muted-foreground">{formatDate(r.incident.closed_at)}</span> : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </CardContent>
        </Card>
      );
    }
    case "petty_cash_transactions": {
      // Under the decision: a button opening the totals and every spend of this petty cash, each
      // recorded and verified one by one. Spending needs the proof of payment.
      const id = record.id as string;
      const [{ data: txns }, { data: proof }] = await Promise.all([
        supabase.from("petty_cash_transactions").select("id, txn_date, description, quantity, unit, price_tzs, amount_tzs, status, approval_step, verified_by, vehicle:vehicles(registration)").eq("petty_cash_request_id", id).is("deleted_at", null).order("txn_date", { ascending: false }),
        supabase.from("attachments").select("id").eq("table_name", "petty_cash_requests").eq("row_id", id).is("deleted_at", null).ilike("label", `${t("admin.petty_cash.doc.proof_of_payment")}%`).limit(1),
      ]);
      const rows = (txns ?? []) as unknown as { id: string; txn_date: string; description: string; quantity: number; unit: string | null; price_tzs: number; amount_tzs: number; status: string; verified_by: string | null; vehicle: { registration: string } | null }[];
      const approved = record.status === "approved";
      const hasProof = (proof ?? []).length > 0;
      const canRecord = !peek && approved && hasProof && session.can("expenses.admin.petty_cash", "create");
      // A draft (or rejected) transaction can be changed by anyone who records petty cash.
      const canChangeDraft = !peek && (session.can("expenses.admin.petty_cash", "create") || session.can("expenses.admin.petty_cash", "edit"));
      const verifiedWord = (s: string) => (s === "approved" ? t("status.verified") : undefined);
      const statusText = (s: string) => verifiedWord(s) ?? t(`status.${s}`);
      // Export: the transactions as shown (with who verified each).
      const exportColumns = [
        { key: "date", header: t("common.date") },
        { key: "description", header: t("admin.petty_cash.description_field") },
        { key: "vehicle", header: t("inspections.vehicle") },
        { key: "quantity", header: t("expenses.misc.quantity") },
        { key: "unit", header: t("expenses.misc.unit") },
        { key: "price", header: t("admin.petty_cash.price") },
        { key: "amount", header: t("expenses.misc.amount") },
        { key: "status", header: t("common.status") },
        { key: "verified_by", header: t("admin.petty_cash.verified_by") },
      ];
      const exportRows = rows.map((r) => ({
        date: formatDate(r.txn_date),
        description: r.description,
        vehicle: r.vehicle?.registration ?? "",
        quantity: Number(r.quantity),
        unit: r.unit ?? "",
        price: Number(r.price_tzs),
        amount: Number(r.amount_tzs),
        status: statusText(r.status),
        verified_by: r.verified_by ?? "",
      }));
      const canExport = session.can("expenses.admin.petty_cash", "export");
      const spent = rows.filter((r) => r.status === "approved").reduce((s, r) => s + Number(r.amount_tzs ?? 0), 0);
      const pending = rows.filter((r) => r.status === "submitted").reduce((s, r) => s + Number(r.amount_tzs ?? 0), 0);
      const received = Number(record.amount_received_tzs ?? 0);
      // Every petty cash of the same person (the list shows only their latest).
      let pq = supabase.from("petty_cash_requests").select("id, request_date, purpose, amount_requested_tzs, amount_approved_tzs, amount_received_tzs, amount_spent_tzs, status").is("deleted_at", null).order("request_date", { ascending: false }).limit(200);
      pq = record.requester_id ? pq.eq("requester_id", record.requester_id as string) : pq.ilike("requester_name", String(record.requester_name ?? ""));
      const { data: theirs } = await pq;
      const requests = (theirs ?? []) as { id: string; request_date: string; purpose: string | null; amount_requested_tzs: number | null; amount_approved_tzs: number | null; amount_received_tzs: number | null; amount_spent_tzs: number | null; status: string }[];
      // Balance in hand below the threshold: the HOD verifies the list of all the transactions.
      const balance = received - spent;
      const verifiedAt = (record.hod_list_verified_at as string | null) ?? null;
      const verifiedCount = Number(record.hod_list_count ?? 0);
      const verifiedNow = rows.filter((r) => r.status === "approved").length;
      const lowBalance = approved && received > 0 && balance < PETTY_CASH_HOD_THRESHOLD;
      const hodBlock = verifiedAt ? (
        <div className="rounded-lg border border-success/40 bg-success-bg/40 p-3 text-sm">
          <p className="font-medium text-success">{t("admin.petty_cash.hod_verified", { name: String(record.hod_list_verifier_name ?? ""), date: formatDate(verifiedAt, true) })}</p>
          <p className="text-xs text-muted-foreground">{t("admin.petty_cash.hod_verified_detail", { count: verifiedCount, total: formatTzs(Number(record.hod_list_total_tzs ?? 0)) })}</p>
          {verifiedNow > verifiedCount ? <p className="mt-1 text-xs text-warning">{t("admin.petty_cash.hod_new_since", { count: verifiedNow - verifiedCount })}</p> : null}
        </div>
      ) : lowBalance ? (
        <div className="space-y-2 rounded-lg border border-warning/40 bg-warning-bg/40 p-3 text-sm">
          <p className="font-medium">{t("admin.petty_cash.hod_verify_due", { amount: formatTzs(PETTY_CASH_HOD_THRESHOLD) })}</p>
          <p className="text-xs text-muted-foreground">
            {pending ? t("admin.petty_cash.hod_verify_wait") : t("admin.petty_cash.hod_verify_hint", { count: verifiedNow, total: formatTzs(spent) })}
          </p>
          {!peek && session.can("expenses.admin.petty_cash.hod", "approve") && !pending && verifiedNow > 0 ? <PettyCashHodVerify requestId={id} count={verifiedNow} total={spent} /> : null}
        </div>
      ) : null;
      return (
        <div className="space-y-2">
        {hodBlock}
        <ViewAllDialog label={t("admin.petty_cash.view_all_transactions")} title={t("admin.petty_cash.transactions")} description={t("admin.petty_cash.view_all_hint", { count: rows.length })}>
        <div className="space-y-4">
          <HubSummary
            tiles={[
              { label: t("admin.petty_cash.amount_approved"), value: record.amount_approved_tzs == null ? "—" : formatTzs(Number(record.amount_approved_tzs)) },
              { label: t("admin.petty_cash.amount_received"), value: formatTzs(received) },
              { label: t("admin.petty_cash.amount_spent"), value: formatTzs(spent), sub: pending ? t("admin.petty_cash.awaiting_approval", { amount: formatTzs(pending) }) : undefined },
              { label: t("admin.petty_cash.balance"), value: formatTzs(received - spent), tone: received - spent < 0 ? "danger" : undefined },
            ]}
          />
          <Card>
            <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
              <div>
                <CardTitle className="text-base">{t("admin.petty_cash.transactions")}</CardTitle>
                <CardDescription>
                  {!approved ? t("admin.petty_cash.spend_after_approval") : !hasProof ? t("admin.petty_cash.spend_after_proof") : t("admin.petty_cash.transactions_hint_new")}
                </CardDescription>
              </div>
              <div className="flex flex-wrap gap-2">
                {canExport ? (
                  <ExportMenu
                    columns={exportColumns}
                    rows={exportRows}
                    filename={`petty-cash-transactions-${String(record.requester_name ?? "").trim() || id.slice(0, 8)}`}
                    title={t("admin.petty_cash.transactions")}
                    subtitle={[record.requester_name, record.request_date ? formatDate(record.request_date as string) : null, record.purpose].filter(Boolean).join(" · ")}
                  />
                ) : null}
                {canRecord ? (
                  <Button asChild className="h-10">
                    <Link href={`/administration/petty-cash/transactions/new?request=${id}`}>
                      <Plus /> {t("admin.petty_cash.add_transaction")}
                    </Link>
                  </Button>
                ) : null}
              </div>
            </CardHeader>
            <CardContent className="overflow-x-auto">
              {rows.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t("admin.petty_cash.no_transactions")}</p>
              ) : (
                <table className="w-full min-w-140 text-sm">
                  <thead className="text-left text-xs text-muted-foreground">
                    <tr>
                      <th className="py-1 pr-3">{t("common.date")}</th>
                      <th className="py-1 pr-3">{t("admin.petty_cash.description_field")}</th>
                      <th className="py-1 pr-3">{t("inspections.vehicle")}</th>
                      <th className="py-1 pr-3 text-right">{t("expenses.misc.quantity")}</th>
                      <th className="py-1 pr-3 text-right">{t("admin.petty_cash.price")}</th>
                      <th className="py-1 pr-3 text-right">{t("expenses.misc.amount")}</th>
                      <th className="py-1 pr-3">{t("common.status")}</th>
                      <th className="py-1 pr-3">{t("admin.petty_cash.verified_by")}</th>
                      <th className="py-1">
                        <span className="sr-only">{t("common.actions")}</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => (
                      <tr key={r.id} className="border-t">
                        <td className="py-1.5 pr-3">
                          {/* Opens in a pop-up over this petty cash; closing it comes back here. */}
                          <Link href={`/peek/expenses.admin.petty_cash.transactions/${r.id}`} scroll={false} className="font-medium hover:underline">
                            {formatDate(r.txn_date)}
                          </Link>
                        </td>
                        <td className="py-1.5 pr-3">{r.description}</td>
                        <td className="py-1.5 pr-3 whitespace-nowrap">{r.vehicle?.registration ?? <span className="text-muted-foreground">—</span>}</td>
                        <td className="py-1.5 pr-3 text-right tabular-nums">
                          {formatNumber(Number(r.quantity), 2)} {r.unit ?? ""}
                        </td>
                        <td className="py-1.5 pr-3 text-right tabular-nums">{formatTzs(Number(r.price_tzs))}</td>
                        <td className="py-1.5 pr-3 text-right font-medium tabular-nums">{formatTzs(Number(r.amount_tzs))}</td>
                        <td className="py-1.5 pr-3">
                          <StatusChip status={r.status} label={verifiedWord(r.status)} />
                        </td>
                        <td className="py-1.5 pr-3 text-xs whitespace-pre-line">{r.verified_by || <span className="text-muted-foreground">—</span>}</td>
                        <td className="py-1.5 text-right">
                          {canChangeDraft && (r.status === "draft" || r.status === "rejected") ? (
                            <Button asChild variant="ghost" size="sm">
                              <Link href={`/administration/petty-cash/transactions/${r.id}?edit=1`}>
                                <Pencil /> {t("common.edit")}
                              </Link>
                            </Button>
                          ) : null}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </CardContent>
          </Card>
        </div>
        </ViewAllDialog>
        {/* Every petty cash of this person: From and To dates (the list's, else this month), search,
            status and export of what is shown. */}
        {peek ? null : (
          <RecordHistoryDialog
            label={t("admin.petty_cash.view_all_requests")}
            title={t("admin.petty_cash.requests_of", { name: String(record.requester_name ?? "") })}
            description={t("admin.petty_cash.requests_hint", { count: requests.length })}
            currentId={id}
            dateKey="request_date"
            searchKeys={["purpose", "status"]}
            exportName={canExport ? `petty-cash-${String(record.requester_name ?? "").trim() || id.slice(0, 8)}` : undefined}
            rows={requests.map((r) => ({
              id: r.id,
              href: r.id === record.id ? `/administration/petty-cash/${r.id}` : `/peek/expenses.admin.petty_cash/${r.id}`,
              request_date: r.request_date,
              purpose: r.purpose ?? "",
              requested: Number(r.amount_requested_tzs ?? 0),
              received: Number(r.amount_received_tzs ?? 0),
              spent: Number(r.amount_spent_tzs ?? 0),
              balance: Number(r.amount_received_tzs ?? 0) - Number(r.amount_spent_tzs ?? 0),
              status: r.status,
            }))}
            columns={[
              { key: "request_date", label: t("common.date"), kind: "date" },
              { key: "purpose", label: t("admin.petty_cash.purpose") },
              { key: "requested", label: t("admin.petty_cash.amount_requested"), kind: "tzs" },
              { key: "received", label: t("admin.petty_cash.amount_received"), kind: "tzs" },
              { key: "spent", label: t("admin.petty_cash.amount_spent"), kind: "tzs" },
              { key: "balance", label: t("admin.petty_cash.balance"), kind: "tzs" },
              { key: "status", label: t("common.status"), kind: "status" },
            ]}
          />
        )}
        </div>
      );
    }
    case "post_crash_response": {
      // Steps I to V of the response; responses recorded before the steps stay listed below them.
      const id = record.id as string;
      if (!id) return null;
      const [{ data: steps }, { data: earlier }] = await Promise.all([
        supabase.from("incident_response_steps").select("id, step, status, details, opened_at, closed_at").eq("incident_id", id).is("deleted_at", null),
        supabase.from("incident_responses").select("id, response_date, response, responsible").eq("incident_id", id).is("deleted_at", null).order("response_date"),
      ]);
      const older = (earlier ?? []) as { id: string; response_date: string; response: string; responsible: string | null }[];
      const canWork = session.can("expenses.safety.incidents", "create") || session.can("expenses.safety.incidents", "edit");
      return (
        <>
          <PostCrashResponse
            incidentId={id}
            injuries={Number(record.injuries_count ?? 0)}
            fatalities={Number(record.fatalities_count ?? 0)}
            steps={(steps ?? []) as PcrStepRow[]}
            canWork={canWork}
            path="/expenses/safety/incidents"
          />
          {older.length ? (
            <Card className="mt-4">
              <CardHeader>
                <CardTitle className="text-base">{t("pcr.earlier")}</CardTitle>
                <CardDescription>{t("pcr.earlier_hint")}</CardDescription>
              </CardHeader>
              <CardContent>
                <ul className="space-y-2 text-sm">
                  {older.map((r) => (
                    <li key={r.id} className="rounded-lg border p-2">
                      <span className="font-medium tabular-nums">{formatDate(r.response_date)}</span>: <span className="whitespace-pre-line">{r.response}</span>
                      {r.responsible ? <span className="text-muted-foreground"> ({r.responsible})</span> : null}
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          ) : null}
        </>
      );
    }
    case "driver_trainings": {
      // Every course this driver has done, newest first: course, trainer, date, refresher, certificates.
      const driverId = record.driver_id as string | null;
      if (!driverId) return null;
      const { data } = await supabase
        .from("mandatory_training_courses")
        .select("id, training_id, course, trainer, date_completed, refresher_date, course_type:training_course_types(name, certificate), training:mandatory_trainings!inner(driver_id, deleted_at)")
        .eq("training.driver_id", driverId)
        .is("training.deleted_at", null)
        .is("deleted_at", null)
        .order("date_completed", { ascending: false, nullsFirst: false });
      const list = (data ?? []) as unknown as CourseLine[];
      const docs = await loadDocs("mandatory_trainings", [...new Set(list.map((x) => x.training_id))]);
      const certFor = (x: (typeof list)[number]) => {
        const all = docs.get(x.training_id) ?? [];
        const own = all.filter((d) => d.label === lineCertificate(x));
        return own.length ? own : all;
      };
      return (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t("training.driver_trainings", { count: list.length })}</CardTitle>
            <CardDescription>{t("training.driver_trainings_hint")}</CardDescription>
          </CardHeader>
          <CardContent className="overflow-x-auto">
            <table className="w-full min-w-180 text-sm">
              <thead className="text-left text-xs text-muted-foreground">
                <tr>
                  <th className="py-1 pr-3">{t("expenses.trainings.course")}</th>
                  <th className="py-1 pr-3">{t("expenses.trainings.trainer")}</th>
                  <th className="py-1 pr-3">{t("expenses.trainings.date_completed")}</th>
                  <th className="py-1 pr-3">{t("expenses.trainings.refresher")}</th>
                  <th className="py-1">{t("docs.column")}</th>
                </tr>
              </thead>
              <tbody>
                {list.map((x) => (
                  <tr key={x.id} className={x.training_id === record.id ? "border-t bg-muted/40 align-top" : "border-t align-top"}>
                    <td className="py-2 pr-3">
                      <Link href={`/expenses/trainings/mandatory/${x.training_id}`} className="font-medium hover:underline">
                        {lineCourse(x)}
                      </Link>
                    </td>
                    <td className="py-2 pr-3">{x.trainer ?? ""}</td>
                    <td className="py-2 pr-3 whitespace-nowrap">{formatDate(x.date_completed)}</td>
                    <td className="py-2 pr-3">{x.refresher_date ? <ReminderChip date={x.refresher_date} showDate /> : <span className="text-muted-foreground">{t("expenses.trainings.done_once")}</span>}</td>
                    <td className="py-2">
                      <DocButton docs={certFor(x)} compact />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      );
    }
    case "misc_petty_cash": {
      // A misc expense from petty cash: whose petty cash it is, and where it is changed.
      if (record.source !== "petty_cash") return null;
      return (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t("expenses.misc.from_petty_cash", { name: String(record.petty_cash_owner ?? "") })}</CardTitle>
            <CardDescription>{t("expenses.misc.from_petty_cash_hint")}</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-2">
            {record.petty_cash_transaction_id ? (
              <Button asChild variant="view" className="h-10">
                <Link href={`/administration/petty-cash/transactions/${record.petty_cash_transaction_id as string}`}>{t("expenses.misc.open_transaction")}</Link>
              </Button>
            ) : null}
            {record.petty_cash_request_id ? (
              <Button asChild variant="view" className="h-10">
                <Link href={`/administration/petty-cash/${record.petty_cash_request_id as string}`}>{t("expenses.misc.open_petty_cash")}</Link>
              </Button>
            ) : null}
          </CardContent>
        </Card>
      );
    }
    case "driver_done_courses": {
      // Above a new training record for a driver: each course they have done (the latest of each), when,
      // by whom and until when, so a course still valid is not recorded again by mistake.
      const driverId = record.driver_id as string | null;
      if (!driverId) return null;
      const [{ data }, { data: driver }] = await Promise.all([
        supabase
          .from("mandatory_training_courses")
          .select("id, training_id, course, trainer, date_completed, refresher_date, course_type:training_course_types(name, certificate), training:mandatory_trainings!inner(driver_id, deleted_at)")
          .eq("training.driver_id", driverId)
          .is("training.deleted_at", null)
          .is("deleted_at", null)
          .order("date_completed", { ascending: false, nullsFirst: false }),
        supabase.from("drivers").select("full_name").eq("id", driverId).maybeSingle(),
      ]);
      const seen = new Set<string>();
      const list = ((data ?? []) as unknown as CourseLine[]).filter((x) => {
        if (seen.has(x.course)) return false;
        seen.add(x.course);
        return true;
      });
      const name = (driver as { full_name?: string } | null)?.full_name ?? "";
      const today = todayISO();
      const yearAgo = daysFromNowISO(-365);
      return (
        <Card className="mb-4">
          <CardHeader>
            <CardTitle className="text-base">{t("training.done_courses_title", { name })}</CardTitle>
            <CardDescription>{list.length ? t("training.done_courses_hint") : t("training.done_courses_none")}</CardDescription>
          </CardHeader>
          {list.length ? (
            <CardContent className="overflow-x-auto">
              <table className="w-full min-w-160 text-sm">
                <thead className="text-left text-xs text-muted-foreground">
                  <tr>
                    <th className="py-1 pr-3">{t("expenses.trainings.course")}</th>
                    <th className="py-1 pr-3">{t("expenses.trainings.date_completed")}</th>
                    <th className="py-1 pr-3">{t("expenses.trainings.trainer")}</th>
                    <th className="py-1 pr-3">{t("expenses.trainings.refresher")}</th>
                    <th className="py-1">{t("common.status")}</th>
                  </tr>
                </thead>
                <tbody>
                  {list.map((x) => {
                    const valid = x.refresher_date ? x.refresher_date >= today : true;
                    const recent = !!x.date_completed && x.date_completed >= yearAgo;
                    return (
                      <tr key={x.id} className="border-t">
                        <td className="py-1.5 pr-3 font-medium">{lineCourse(x)}</td>
                        <td className="py-1.5 pr-3 whitespace-nowrap">{formatDate(x.date_completed)}</td>
                        <td className="py-1.5 pr-3">{x.trainer ?? ""}</td>
                        <td className="py-1.5 pr-3">{x.refresher_date ? <ReminderChip date={x.refresher_date} showDate /> : <span className="text-muted-foreground">{t("expenses.trainings.done_once")}</span>}</td>
                        <td className="py-1.5">
                          {valid ? (
                            <StatusChip status="valid" tone="success" label={recent ? t("training.done_this_year") : t("training.still_valid")} />
                          ) : (
                            <StatusChip status="expired" tone="danger" label={t("training.needs_refresher")} />
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </CardContent>
          ) : null}
        </Card>
      );
    }
    case "toolbox_coverage": {
      // The talk's totals, then each topic with its subtopics to tick and its proof.
      const id = record.id as string;
      if (!id) return null;
      const { data } = await supabase
        .from("toolbox_topics")
        .select("id, title, covered, line_no, subtopics:toolbox_subtopics(id, title, covered, line_no, deleted_at)")
        .eq("plan_id", id)
        .is("deleted_at", null)
        .order("line_no");
      const raw = (data ?? []) as { id: string; title: string; covered: boolean; subtopics: { id: string; title: string; covered: boolean; line_no: number; deleted_at: string | null }[] | null }[];
      const topics: CoverageTopic[] = raw.map((x) => ({
        id: x.id,
        title: x.title,
        covered: x.covered,
        subtopics: (x.subtopics ?? []).filter((s) => !s.deleted_at).sort((a, b) => a.line_no - b.line_no).map((s) => ({ id: s.id, title: s.title, covered: s.covered })),
      }));
      const docs = await loadDocs("toolbox_topics", topics.map((x) => x.id));
      const c = toolboxCounts([{ topic_rows: topics.map((x) => ({ covered: x.covered, deleted_at: null, subtopics: x.subtopics.map((s) => ({ covered: s.covered, deleted_at: null })) })) }]);
      const canTick = session.can("expenses.trainings.toolbox", "create") || session.can("expenses.trainings.toolbox", "edit");
      return (
        <div className="space-y-4">
          <HubSummary tiles={toolboxTiles(c)} />
          <ToolboxCoverage planId={id} topics={topics} docs={Object.fromEntries(docs)} canTick={canTick} canAttach={canTick} />
        </div>
      );
    }
    case "fuel_issue": {
      // Once approved: the totals of the fuel issued (recorded automatically on approval).
      if (record.status !== "approved" && record.status !== "completed") return null;
      const { data: issue } = await supabase.from("fuel_issues").select("km_run, fuel_issued_l, consumption_km_per_l, total_cost_tzs").eq("fuel_request_id", record.id as string).is("deleted_at", null).maybeSingle();
      const i = issue as { km_run: number | null; fuel_issued_l: number | null; consumption_km_per_l: number | null; total_cost_tzs: number | null } | null;
      const prev = record.previous_odometer == null ? null : Number(record.previous_odometer);
      const curr = record.current_odometer == null ? null : Number(record.current_odometer);
      const kmRun = i?.km_run != null ? Number(i.km_run) : prev != null && curr != null ? curr - prev : null;
      const litres = i?.fuel_issued_l != null ? Number(i.fuel_issued_l) : record.approved_l != null ? Number(record.approved_l) : null;
      const ratio = i?.consumption_km_per_l != null ? Number(i.consumption_km_per_l) : kmRun != null && litres ? kmRun / litres : null;
      const cost = i?.total_cost_tzs != null ? Number(i.total_cost_tzs) : null;
      const items = [
        { label: t("daily_use.fuel.km_run"), value: kmRun != null ? `${formatNumber(kmRun)} km` : "—" },
        { label: t("daily_use.fuel.consumption"), value: ratio != null ? `${formatNumber(ratio, 2)} km/L` : "—" },
        { label: t("daily_use.fuel.total_cost"), value: cost != null ? formatTzs(cost) : "—" },
      ];
      return (
        <div className="page-card grid gap-4 p-4 sm:grid-cols-3 md:p-5">
          {items.map((x) => (
            <div key={x.label}>
              <p className="text-xs text-muted-foreground">{x.label}</p>
              <p className="mt-0.5 text-xl font-bold tabular-nums">{x.value}</p>
            </div>
          ))}
        </div>
      );
    }
    case "trip_runs": {
      // The trips the driver made for this request, the totals and the trip on its way.
      if (!["approved", "completed"].includes(String(record.status))) return null;
      const { data } = await supabase.rpc("request_trip_runs", { p_id: record.id as string });
      const runs = data as {
        trips: { id: string; from: string; to: string | null; log_date: string; departure_time: string | null; arrival_time: string | null; km_start: number; km_end: number | null; km: number | null; driver: string | null }[];
        total_km: number;
        total_minutes: number;
        on_trip: boolean | null;
        completed_at: string | null;
        completed_by: string | null;
      } | null;
      if (!runs) return null;
      const hm = (m: number) => (m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`);
      const open = runs.trips.find((x) => x.km_end === null);
      const status = runs.completed_at
        ? t("daily_use.trips.runs_ended", { date: formatDate(runs.completed_at, true), name: runs.completed_by ?? "" })
        : open
          ? t("daily_use.trips.runs_on_trip", { place: open.from, time: (open.departure_time ?? "").slice(0, 5) })
          : runs.trips.length > 0
            ? t("daily_use.trips.runs_between")
            : t("daily_use.trips.runs_none");
      return (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t("daily_use.trips.runs_title")}</CardTitle>
            <CardDescription>{t("daily_use.trips.runs_hint")}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-3 text-sm sm:grid-cols-3">
              <div className={`rounded-lg p-3 ${open && !runs.completed_at ? "bg-primary/10" : "bg-muted/60"}`}>
                <span className="block text-xs text-muted-foreground">{t("common.status")}</span>
                <span className="font-semibold">{status}</span>
              </div>
              <div className="rounded-lg bg-muted/60 p-3">
                <span className="block text-xs text-muted-foreground">{t("daily_use.trips.runs_total_km")}</span>
                <span className="text-lg font-semibold tabular-nums">{formatNumber(runs.total_km, 0)} km</span>
              </div>
              <div className="rounded-lg bg-muted/60 p-3">
                <span className="block text-xs text-muted-foreground">{t("daily_use.trips.runs_total_time")}</span>
                <span className="text-lg font-semibold tabular-nums">{hm(Number(runs.total_minutes))}</span>
              </div>
            </div>
            {runs.trips.length > 0 ? (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b text-left">
                      <th className="py-2 pr-3 font-bold text-foreground">#</th>
                      <th className="py-2 pr-3 font-bold text-foreground">{t("common.date")}</th>
                      <th className="py-2 pr-3 font-bold text-foreground">{t("daily_use.trips.runs_from")}</th>
                      <th className="py-2 pr-3 font-bold text-foreground">{t("daily_use.trips.runs_to")}</th>
                      <th className="py-2 pr-3 text-right font-bold text-foreground">{t("daily_use.km_log.km_start")}</th>
                      <th className="py-2 pr-3 text-right font-bold text-foreground">{t("daily_use.km_log.km_end")}</th>
                      <th className="py-2 text-right font-bold text-foreground">{t("trip.km_run")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {runs.trips.map((r, i) => (
                      <tr key={r.id} className="border-b last:border-0 align-top">
                        <td className="py-2 pr-3 tabular-nums">{i + 1}</td>
                        <td className="py-2 pr-3 whitespace-nowrap">{formatDate(r.log_date)}</td>
                        <td className="py-2 pr-3">
                          {r.from}
                          <span className="block text-xs text-muted-foreground">{(r.departure_time ?? "").slice(0, 5)}</span>
                        </td>
                        <td className="py-2 pr-3">
                          {r.to ?? t("trip.in_transit")}
                          <span className="block text-xs text-muted-foreground">{(r.arrival_time ?? "").slice(0, 5)}</span>
                        </td>
                        <td className="py-2 pr-3 text-right tabular-nums">{formatNumber(r.km_start, 0)}</td>
                        <td className="py-2 pr-3 text-right tabular-nums">{r.km_end === null ? "—" : formatNumber(r.km_end, 0)}</td>
                        <td className="py-2 text-right font-medium tabular-nums">{r.km === null ? "—" : formatNumber(r.km, 0)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}
          </CardContent>
        </Card>
      );
    }
    case "requester_requests": {
      // This person's requests in the dates chosen on the list (the current month by default),
      // changeable here, with search, status and the counts; each opens the same page.
      const name = String(record.requester_name ?? "").trim();
      if (!name) return null;
      const { data } = await supabase
        .from("vehicle_requests")
        .select("id, requested_at, trip_type, destination, date_needed, status")
        .eq("requester_name", name)
        .is("deleted_at", null)
        .order("requested_at", { ascending: false })
        .limit(1000);
      const list = (data ?? []) as { id: string; requested_at: string | null; trip_type: string | null; destination: string | null; date_needed: string | null; status: string }[];
      return (
        <RecordHistoryDialog
          inline
          statusTiles
          label={t("trips.person_requests_title", { name })}
          exportName={session.can("daily_use.trip_requests", "export") ? "vehicle-requests" : undefined}
          title={t("trips.person_requests_title", { name })}
          description={t("history.hint")}
          currentId={record.id as string}
          dateKey="requested_day"
          searchKeys={["trip", "status"]}
          rows={list.map((x) => ({
            id: x.id,
            href: x.id === record.id ? `/daily-use/trip-requests/${x.id}` : `/peek/daily_use.trip_requests/${x.id}`,
            requested_at: x.requested_at,
            // The day in East Africa Time (a request at 01:00 is on that day, not the day before in UTC).
            requested_day: x.requested_at ? new Date(x.requested_at).toLocaleDateString("en-CA", { timeZone: "Africa/Dar_es_Salaam" }) : null,
            trip: [x.trip_type ? t(`daily_use.trips.type.${x.trip_type}`) : "", x.destination ?? ""].filter(Boolean).join(": "),
            date_needed: x.date_needed,
            status: x.status,
          }))}
          columns={[
            { key: "requested_at", label: t("daily_use.trips.col.time_date"), kind: "datetime" },
            { key: "trip", label: t("daily_use.trips.col.trip") },
            { key: "date_needed", label: t("daily_use.trips.date_needed"), kind: "date" },
            { key: "status", label: t("common.status"), kind: "status" },
          ]}
        />
      );
    }
    case "trip_assignment": {
      // Driver and vehicle names come through request_assignment: the requester may not read drivers or vehicles.
      const [{ data: assignment }, { data: reviews }, { data: people }] = await Promise.all([
        supabase.from("vehicle_assignments").select("*").eq("vehicle_request_id", record.id as string).is("deleted_at", null).order("assigned_at", { ascending: false }).limit(1).maybeSingle(),
        supabase.from("jmp_reviews").select("*").eq("vehicle_request_id", record.id as string).order("step_order"),
        supabase.rpc("request_assignment", { p_id: record.id as string }),
      ]);
      if (!assignment && (!reviews || reviews.length === 0)) return null;
      // JMP: each step's files, and the step the signed-in person may do now.
      const jmpRows = (reviews ?? []) as JmpReview[];
      const jmpMethod = record.jmp_method === "manual" ? "manual" : "automatic";
      const jmpDocs = await loadDocs("jmp_reviews", jmpRows.map((r) => r.id));
      const nextStep = jmpRows.filter((r) => ["prepare", "requester", "hse_manager"].includes(r.step)).find((r) => r.decision === null) ?? null;
      let actionableId: string | null = null;
      if (nextStep) {
        if (jmpMethod === "manual") {
          const { data: ok } = await supabase.rpc("can_upload_jmp_file", { p_review: nextStep.id });
          if (ok) actionableId = nextStep.id;
        } else if (session.can(nextStep.required_resource, "approve")) {
          actionableId = nextStep.id;
        }
      }
      const a = assignment as Record<string, unknown> | null;
      const named = people as { driver: string | null; driver_phone: string | null; vehicle: string | null; registration: string | null } | null;
      const driver = named?.driver ? { full_name: named.driver, phone: named.driver_phone } : null;
      const vehicle = named?.registration ? { registration: named.registration, label: named.vehicle } : null;
      return (
        <div className="space-y-6">
          {a ? (
            <Card>
              <CardHeader>
                <CardTitle className="text-base">{t("daily_use.trips.assignment")}</CardTitle>
              </CardHeader>
              <CardContent className="grid gap-4 text-sm sm:grid-cols-2">
                <div>
                  <p className="text-xs text-muted-foreground">{t("approval.assigned_driver")}</p>
                  <p className="font-medium">
                    {driver?.full_name ?? t("common.na")} {driver?.phone ? `(${driver.phone})` : ""}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">{t("approval.assigned_vehicle")}</p>
                  <p className="font-medium">{vehicle ? (vehicle.label ? `${vehicle.label}, ${vehicle.registration}` : vehicle.registration) : t("common.na")}</p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">{t("approval.approver_name")}</p>
                  <p className="font-medium">{(a.approver_name as string) ?? t("common.na")}</p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">{t("approval.signature")}</p>
                  <SignatureSummary value={a.approver_signature as SignatureValue | null} />
                </div>
                {record.trip_type === "long" ? (
                  <div className="sm:col-span-2">
                    <p className="mb-2 text-xs text-muted-foreground">{t("daily_use.trips.jmp_attach")}</p>
                    <AttachmentsBox table="vehicle_requests" rowId={record.id as string} resource="daily_use.trip_requests" bucket="jmp" labels={[t("daily_use.trips.jmp")]} multiple={false} readOnly={!session.can("daily_use.trip_requests", "approve")} />
                  </div>
                ) : null}
              </CardContent>
            </Card>
          ) : null}
          {jmpRows.length > 0 ? (
            <JmpReviewPanel
              requestId={record.id as string}
              reviews={jmpRows.map((r) => ({ ...r, docs: jmpDocs.get(r.id) ?? [] }))}
              method={jmpMethod}
              actionableId={actionableId}
              monitorsNotifiedAt={(record.jmp_monitors_notified_at as string | null) ?? null}
              approved={record.status === "approved" || record.status === "completed"}
            />
          ) : null}
        </div>
      );
    }
    case "travel_notify": {
      // Send the pickup details to the traveller by email and SMS.
      if (!record.id) return null;
      return (
        <TravelNotify
          id={record.id as string}
          path={record.direction === "arrival" ? "/travel/arrivals" : "/travel/departures"}
          email={contactsOf(record, "email") ?? ((record.traveller_email as string | null) ?? null)}
          phone={contactsOf(record, "phone") ?? ((record.traveller_phone as string | null) ?? null)}
          sentAt={(record.notified_at as string | null) ?? null}
          sentTo={(record.notified_to as string | null) ?? null}
          canSend={session.can("expenses.travel", "edit") || session.can("expenses.travel", "create")}
        />
      );
    }
    case "work_order_email": {
      // Send the work order to the service provider by email.
      if (!record.id) return null;
      return (
        <WorkOrderEmail
          id={record.id as string}
          email={(record.provider_email as string | null) ?? null}
          emailedAt={(record.emailed_at as string | null) ?? null}
          emailedTo={(record.emailed_to as string | null) ?? null}
          canSend={session.can("expenses.maintenance.costs", "edit") || session.can("expenses.maintenance.costs", "create")}
        />
      );
    }
    case "leave_plan_summary": {
      // 1. Entitled leave summary: each leave type with its days from Leave settings, the days taken
      // (approved) in the current leave year and the balance. "-" for types the person cannot take.
      const year = new Date(new Date().toLocaleString("en-US", { timeZone: "Africa/Dar_es_Salaam" })).getFullYear();
      const [{ data: usage }, { data: cats }, { data: person }] = await Promise.all([
        supabase.rpc("leave_usage"),
        supabase.from("leave_categories").select("id, name, days_entitled, applies_to, is_active, sort_order").is("deleted_at", null),
        supabase.from("profiles").select("sex, driver:drivers!profiles_driver_fk(sex)").eq("id", record.employee_id as string).maybeSingle(),
      ]);
      const pr = person as { sex?: string | null; driver?: { sex?: string | null } | { sex?: string | null }[] | null } | null;
      const drv = Array.isArray(pr?.driver) ? pr?.driver[0] : pr?.driver;
      const sex = pr?.sex ?? drv?.sex ?? null;
      // The order asked for: Annual, Maternity, Paternity, Sick, Compassionate, then any other type.
      const ORDER = ["annual", "maternity", "paternity", "sick", "compassionate"];
      const rank = (n: string) => {
        const i = ORDER.findIndex((k) => n.toLowerCase().startsWith(k));
        return i < 0 ? ORDER.length : i;
      };
      const list = ((cats ?? []) as Record<string, unknown>[])
        .filter((c) => c.is_active !== false || c.id === record.category_id)
        .sort((x, y) => rank(String(x.name)) - rank(String(y.name)) || Number(x.sort_order ?? 0) - Number(y.sort_order ?? 0));
      const rows = list.map((c) => {
        const eligible = !!sex && (c.applies_to === "all" || c.applies_to === sex);
        const u = ((usage ?? []) as Record<string, unknown>[]).find((x) => x.employee_id === record.employee_id && x.category_id === c.id && Number(x.year) === year);
        const entitled = Number(c.days_entitled ?? 0);
        const taken = Number(u?.used_days ?? 0);
        return { id: c.id as string, name: String(c.name), eligible, entitled, taken, balance: entitled - taken, current: c.id === record.category_id };
      });
      const dash = "-";
      return (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t("expenses.leave.entitled_summary")}</CardTitle>
            <CardDescription>{sex ? t("expenses.leave.entitled_summary_hint", { year }) : t("expenses.leave.gender_missing")}</CardDescription>
          </CardHeader>
          <CardContent className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-xs text-muted-foreground">
                <tr>
                  <th className="py-1.5 pr-3 text-left">{t("expenses.leave.col.category")}</th>
                  <th className="py-1.5 px-3 text-center">{t("expenses.leave.col.entitled")}</th>
                  <th className="py-1.5 px-3 text-center">{t("expenses.leave.col.taken")}</th>
                  <th className="py-1.5 pl-3 text-center">{t("expenses.leave.col.balance")}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className={r.current ? "border-t bg-primary/5 font-medium" : "border-t"}>
                    <td className="py-2 pr-3">{r.name}</td>
                    <td className="py-2 px-3 text-center tabular-nums">{r.eligible ? formatNumber(r.entitled, 0) : dash}</td>
                    <td className="py-2 px-3 text-center tabular-nums">{r.eligible ? formatNumber(r.taken, 0) : dash}</td>
                    <td className={`py-2 pl-3 text-center font-semibold tabular-nums ${r.eligible && r.balance < 0 ? "text-danger" : ""}`}>{r.eligible ? formatNumber(r.balance, 0) : dash}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      );
    }
    case "leave_balance":
    case "leave_history": {
      // 3. Leave the person already took (approved or completed).
      const { data: taken } = await supabase.from("leave_requests").select("id, date_from, date_to, total_days, status, category:leave_categories(name)").eq("employee_id", record.employee_id as string).in("status", ["approved", "completed"]).is("deleted_at", null).order("date_from", { ascending: false }).limit(20);
      return (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t("expenses.leave.taken_rows")}</CardTitle>
          </CardHeader>
          <CardContent>
            {(taken ?? []).length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("common.na")}</p>
            ) : (
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-muted-foreground">
                  <tr>
                    <th className="py-1">{t("expenses.leave.date_from")}</th>
                    <th className="py-1">{t("expenses.leave.date_to")}</th>
                    <th className="py-1">{t("expenses.leave.days")}</th>
                    <th className="py-1">{t("expenses.leave.category")}</th>
                  </tr>
                </thead>
                <tbody>
                  {((taken ?? []) as Record<string, unknown>[]).map((r) => (
                    <tr key={r.id as string} className={r.id === record.id ? "border-t bg-muted/40" : "border-t"}>
                      <td className="py-1.5">
                        {/* Another leave of the person: all its details in a dialog, then back here. */}
                        {r.id === record.id ? (
                          formatDate(r.date_from as string)
                        ) : (
                          <Link href={`/peek/expenses.leave.requests/${r.id as string}`} className="font-medium hover:underline">
                            {formatDate(r.date_from as string)}
                          </Link>
                        )}
                      </td>
                      <td className="py-1.5">{formatDate(r.date_to as string)}</td>
                      <td className="py-1.5 tabular-nums">{r.total_days as number}</td>
                      <td className="py-1.5">{(r.category as { name?: string } | null)?.name ?? ""}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </CardContent>
        </Card>
      );
    }
    default:
      return null;
  }
}

/** Custom blocks rendered above a module list. */
export async function ListExtra({ name, searchParams, landOn }: { name: string; searchParams?: Record<string, string | string[] | undefined>; landOn?: "month" | "day" }) {
  // The summary cards follow the list's dates (the current month or today when none are chosen).
  const range = rangeFromParams(searchParams, { defaultMonth: landOn === "month", defaultDay: landOn === "day" });
  const when = range?.label ?? t("hub.all_time");
  const session = await getSession();
  if (!session) return null;
  const supabase = await createClient();

  switch (name) {
    case "outstation_summary": {
      // Total cost, allowance and other expenses of the allowances in the chosen dates.
      let q = supabase.from("outstation_requests").select("status, allowance_tzs, other_total_tzs, total_cost_tzs").is("deleted_at", null).limit(5000);
      if (range) q = q.gte("date_from", range.from).lte("date_from", range.to);
      const { data } = await q;
      const rows = ((data ?? []) as { status: string; allowance_tzs: number | null; other_total_tzs: number | null; total_cost_tzs: number | null }[]).filter((r) => r.status !== "rejected" && r.status !== "draft");
      const sum = (k: "allowance_tzs" | "other_total_tzs" | "total_cost_tzs") => rows.reduce((s, r) => s + Number(r[k] ?? 0), 0);
      return (
        <>
          <SummaryDates label={when} />
          <HubSummary
            tiles={[
              { label: t("admin.outstation.tile.total_cost"), value: formatTzs(sum("total_cost_tzs")), sub: t("admin.outstation.tile.count", { count: rows.length }) },
              { label: t("admin.outstation.tile.allowance"), value: formatTzs(sum("allowance_tzs")) },
              { label: t("admin.outstation.tile.other"), value: formatTzs(sum("other_total_tzs")) },
            ]}
          />
        </>
      );
    }
    case "tyre_summary":
    case "tyre_cost_summary":
    case "wash_summary":
    case "wash_cost_summary": {
      // Tyre and wash requests in the chosen dates: Vehicle operations shows where the requests stand,
      // Fleet expenses what the approved ones cost.
      const tyres = name.startsWith("tyre");
      const costView = name.endsWith("_cost_summary");
      const money = tyres ? "total_cost_tzs" : "cost_tzs";
      let q = supabase
        .from(tyres ? "tyre_requests" : "wash_requests")
        .select(`status, vehicle_id, ${money}${tyres ? ", quantity" : ", service_provider"}`)
        .is("deleted_at", null)
        .limit(10000);
      if (range) q = q.gte("request_date", range.from).lte("request_date", range.to);
      const { data } = await q;
      type Row = { status: string; vehicle_id: string | null; total_cost_tzs?: number | null; cost_tzs?: number | null; quantity?: number | null; service_provider?: string | null };
      const all = (data ?? []) as unknown as Row[];
      const done = all.filter((r) => r.status === "approved" || r.status === "completed");
      const cost = (rows: Row[]) => rows.reduce((s, r) => s + Number(r[money] ?? 0), 0);
      const vehicles = (rows: Row[]) => new Set(rows.map((r) => r.vehicle_id).filter(Boolean)).size;
      const qty = (rows: Row[]) => rows.reduce((s, r) => s + Number(r.quantity ?? 0), 0);
      const waiting = all.filter((r) => r.status === "submitted").length;
      const rejected = all.filter((r) => r.status === "rejected").length;
      const k = tyres ? "expenses.tyres.tile" : "expenses.washing.tile";
      // The provider used most (washes).
      const providers = new Map<string, number>();
      for (const r of done) if (r.service_provider) providers.set(r.service_provider, (providers.get(r.service_provider) ?? 0) + 1);
      const top = [...providers.entries()].sort((a, b) => b[1] - a[1])[0];
      const units = tyres ? qty(done) : done.length;
      const tiles = costView
        ? [
            { label: t(`${k}.cost`), value: formatTzs(cost(done)), sub: t(`${k}.approved_count`, { count: done.length }) },
            tyres
              ? { label: t("expenses.tyres.tile.tyres"), value: formatNumber(qty(done)), sub: t("expenses.tyres.tile.tyres_sub") }
              : { label: t("expenses.washing.tile.washes"), value: formatNumber(done.length), sub: top ? t("expenses.washing.tile.top_provider", { name: top[0] }) : undefined },
            { label: t(`${k}.vehicles`), value: formatNumber(vehicles(done)), sub: t(`${k}.vehicles_sub`) },
            { label: t(`${k}.average`), value: units ? formatTzs(cost(done) / units) : "—", sub: t(`${k}.average_sub`) },
          ]
        : [
            { label: t(`${k}.requests`), value: formatNumber(all.length), sub: t(`${k}.vehicles_count`, { count: vehicles(all) }) },
            { label: t(`${k}.waiting`), value: formatNumber(waiting), tone: waiting ? ("warning" as const) : undefined, sub: rejected ? t(`${k}.rejected_count`, { count: rejected }) : undefined },
            tyres
              ? { label: t("expenses.tyres.tile.tyres"), value: formatNumber(qty(done)), sub: t("expenses.tyres.tile.tyres_sub") }
              : { label: t("expenses.washing.tile.washes"), value: formatNumber(done.length), sub: top ? t("expenses.washing.tile.top_provider", { name: top[0] }) : undefined },
            { label: t(`${k}.cost`), value: formatTzs(cost(done)), sub: t(`${k}.approved_count`, { count: done.length }) },
          ];
      return (
        <>
          <SummaryDates label={when} />
          <HubSummary tiles={tiles} />
        </>
      );
    }
    case "misc_summary": {
      // Miscellaneous expenses in the chosen dates: recorded here or verified petty cash.
      let q = supabase.from("misc_expenses").select("source, vehicle_id, amount_tzs").is("deleted_at", null).limit(10000);
      if (range) q = q.gte("expense_date", range.from).lte("expense_date", range.to);
      const { data } = await q;
      const rows = (data ?? []) as { source: string | null; vehicle_id: string | null; amount_tzs: number | null }[];
      const sum = (list: typeof rows) => list.reduce((s, r) => s + Number(r.amount_tzs ?? 0), 0);
      const petty = rows.filter((r) => r.source === "petty_cash");
      const direct = rows.filter((r) => r.source !== "petty_cash");
      const forVehicles = rows.filter((r) => r.vehicle_id);
      return (
        <>
          <SummaryDates label={when} />
          <HubSummary
            tiles={[
              { label: t("expenses.misc.tile.total"), value: formatTzs(sum(rows)), sub: t("expenses.misc.tile.count", { count: rows.length }) },
              { label: t("expenses.misc.tile.direct"), value: formatTzs(sum(direct)), sub: t("expenses.misc.tile.count", { count: direct.length }) },
              { label: t("expenses.misc.tile.petty_cash"), value: formatTzs(sum(petty)), sub: t("expenses.misc.tile.count", { count: petty.length }) },
              {
                label: t("expenses.misc.tile.vehicles"),
                value: formatTzs(sum(forVehicles)),
                sub: t("expenses.misc.tile.vehicles_sub", { count: new Set(forVehicles.map((r) => r.vehicle_id)).size, general: formatTzs(sum(rows) - sum(forVehicles)) }),
              },
            ]}
          />
        </>
      );
    }
    case "trip_summary": {
      // Vehicle requests for the chosen dates (all time by default).
      let q = supabase.from("vehicle_requests").select("status, trip_type, requested_at").is("deleted_at", null).limit(10000);
      if (range) q = q.gte("requested_at", range.from).lte("requested_at", `${range.to}T23:59:59`);
      const { data } = await q;
      const rows = (data ?? []) as { status: string; trip_type: string }[];
      const count = (f: (r: { status: string; trip_type: string }) => boolean) => rows.filter(f).length;
      const waiting = count((r) => r.status === "submitted");
      const rejected = count((r) => r.status === "rejected");
      return (
        <>
          <SummaryDates label={when} />
          <HubSummary
            tiles={[
              { label: t("trips.summary.total"), value: formatNumber(rows.length), sub: t("trips.summary.split", { short: count((r) => r.trip_type === "short"), long: count((r) => r.trip_type === "long") }) },
              { label: t("trips.summary.waiting"), value: formatNumber(waiting), tone: waiting ? "warning" : undefined },
              { label: t("trips.summary.approved"), value: formatNumber(count((r) => r.status === "approved" || r.status === "completed")) },
              { label: t("trips.summary.rejected"), value: formatNumber(rejected), tone: rejected ? "danger" : undefined },
            ]}
          />
        </>
      );
    }
    case "toolbox_summary": {
      // Topics and subtopics of the talks in the chosen dates, and how many are covered.
      let q = supabase.from("toolbox_plans").select("id, topic_rows:toolbox_topics(covered, deleted_at, subtopics:toolbox_subtopics(covered, deleted_at))").is("deleted_at", null).limit(2000);
      if (range) q = q.gte("date_from", range.from).lte("date_from", range.to);
      const { data } = await q;
      const c = toolboxCounts((data ?? []) as Parameters<typeof toolboxCounts>[0]);
      return (
        <>
          <SummaryDates label={when} />
          <HubSummary tiles={toolboxTiles(c)} />
        </>
      );
    }
    case "training_compliance": {
      // Every active driver against the training matrix: what their class needs, what is done (from
      // the course lines, with each line's refresher) and what is planned.
      const [{ data: drivers }, { data: lines }, { data: plans }, courses] = await Promise.all([
        supabase.from("drivers").select("id, full_name, driver_categories").is("deleted_at", null).eq("is_active", true).order("full_name"),
        supabase
          .from("mandatory_training_courses")
          .select("course, trainer, training_id, date_completed, refresher_date, training:mandatory_trainings!inner(driver_id, deleted_at)")
          .is("training.deleted_at", null)
          .is("deleted_at", null)
          .not("date_completed", "is", null)
          .limit(20000),
        supabase.from("training_plans").select("id, driver_id, course, planned_date, notes, created_at").is("deleted_at", null).order("planned_date", { ascending: true }).limit(20000),
        loadTrainingCourses(),
      ]);
      const latest = new Map<string, { done: string; until: string | null; trainer: string | null; trainingId: string }>();
      for (const l of (lines ?? []) as unknown as { course: string; trainer: string | null; training_id: string; date_completed: string; refresher_date: string | null; training: { driver_id: string } }[]) {
        const k = `${l.training.driver_id}|${l.course}`;
        const cur = latest.get(k);
        if (!cur || l.date_completed > cur.done) latest.set(k, { done: l.date_completed, until: l.refresher_date, trainer: l.trainer, trainingId: l.training_id });
      }
      // A plan stays open until a training of that course is done on or after the day it was made.
      const planOf = new Map<string, MatrixPlan>();
      for (const p of (plans ?? []) as { id: string; driver_id: string; course: string; planned_date: string; notes: string | null; created_at: string }[]) {
        const k = `${p.driver_id}|${p.course}`;
        const done = latest.get(k)?.done;
        if (done && done >= p.created_at.slice(0, 10)) continue;
        if (!planOf.has(k)) planOf.set(k, { id: p.id, date: p.planned_date, notes: p.notes });
      }
      const today = todayISO();
      const soon = daysFromNowISO(30);
      let compliant = 0;
      let gaps = 0;
      let noCategory = 0;
      let planned = 0;
      const rows: MatrixDriver[] = ((drivers ?? []) as { id: string; full_name: string; driver_categories: string[] | null }[]).map((d) => {
        const cats = d.driver_categories ?? [];
        if (!cats.length) noCategory++;
        let missing = 0;
        const cells = courses.map((c) => {
          const course = c.code;
          const need = needFor(c, cats);
          const got = latest.get(`${d.id}|${course}`);
          const done = got?.done ?? null;
          const until = got ? got.until : null;
          const state = !done ? "missing" : until && until < today ? "expired" : until && until <= soon ? "due" : "valid";
          if (isRequired(need) && (state === "missing" || state === "expired")) missing++;
          const plan = planOf.get(`${d.id}|${course}`) ?? null;
          if (plan) planned++;
          return { course, name: c.name, frequency: c.frequency, need, done, until, state, plan, trainer: got?.trainer ?? null, trainingId: got?.trainingId ?? null } as MatrixDriver["cells"][number];
        });
        if (cats.length && missing === 0) compliant++;
        if (missing) gaps++;
        return { id: d.id, name: d.full_name, categories: cats, cells, missing };
      });
      return (
        <div className="space-y-4">
          <HubSummary
            tiles={[
              { label: t("training.tile.drivers"), value: formatNumber(rows.length), sub: noCategory ? t("training.tile.no_category", { count: noCategory }) : undefined, tone: noCategory ? "warning" : undefined },
              { label: t("training.tile.compliant"), value: formatNumber(compliant), sub: t("training.tile.compliant_sub") },
              { label: t("training.tile.gaps"), value: formatNumber(gaps), sub: t("training.tile.gaps_sub"), tone: gaps ? "danger" : undefined },
              { label: t("training.tile.planned"), value: formatNumber(planned), sub: t("training.tile.planned_sub") },
            ]}
          />
          <TrainingMatrix
            courses={courses}
            drivers={rows}
            canAdd={session.can("expenses.trainings.mandatory", "create")}
            canPlan={session.can("expenses.trainings.mandatory", "create") || session.can("expenses.trainings.mandatory", "edit")}
            canExport={session.can("expenses.trainings.mandatory", "export")}
          />
        </div>
      );
    }
    case "incident_summary": {
      // Accidents and near misses, injuries and fatalities, crashes by category, and the crash rates
      // (per 1,000,000 km driven, from the km logs) in the chosen dates.
      let q = supabase.from("incidents").select("incident_type, crash_category, injuries_count, fatalities_count").is("deleted_at", null).limit(5000);
      if (range) q = q.gte("occurred_at", `${range.from}T00:00:00+03:00`).lte("occurred_at", `${range.to}T23:59:59+03:00`);
      let kq = supabase.from("km_logs").select("total_km").is("deleted_at", null).limit(100000);
      if (range) kq = kq.gte("log_date", range.from).lte("log_date", range.to);
      const [{ data }, { data: kmRows }] = await Promise.all([q, kq]);
      const rows = (data ?? []) as { incident_type: string | null; crash_category: string | null; injuries_count: number | null; fatalities_count: number | null }[];
      const nearMisses = rows.filter((r) => r.incident_type === "near_miss").length;
      const sum = (k: "injuries_count" | "fatalities_count") => rows.reduce((s, r) => s + Number(r[k] ?? 0), 0);
      const fatalities = sum("fatalities_count");
      const crashes = rows.filter((r) => r.incident_type !== "near_miss");
      const byCat = (c: string) => crashes.filter((r) => r.crash_category === c).length;
      const severe = byCat("C") + byCat("M") + byCat("S");
      const total = severe + byCat("O");
      const km = ((kmRows ?? []) as { total_km: number | null }[]).reduce((s, r) => s + Number(r.total_km ?? 0), 0);
      const rate = (n: number) => (km > 0 ? formatNumber((n * 1_000_000) / km, 2) : "—");
      const unset = crashes.filter((r) => !r.crash_category).length;
      return (
        <>
          <SummaryDates label={when} />
          <HubSummary
            tiles={[
              { label: t("expenses.safety.tile.total"), value: formatNumber(rows.length), sub: t("expenses.safety.tile.total_sub", { accidents: rows.length - nearMisses, near_misses: nearMisses }) },
              { label: t("expenses.safety.tile.injuries"), value: formatNumber(sum("injuries_count")), sub: t("expenses.safety.tile.in_records", { count: rows.length }) },
              { label: t("expenses.safety.tile.fatalities"), value: formatNumber(fatalities), sub: t("expenses.safety.tile.in_records", { count: rows.length }), tone: fatalities ? "danger" : undefined },
            ]}
          />
          <HubSummary
            tiles={[
              {
                label: t("expenses.safety.tile.categories"),
                value: `${byCat("C")} · ${byCat("M")} · ${byCat("S")} · ${byCat("O")}`,
                sub: unset ? t("expenses.safety.tile.categories_unset", { count: unset }) : t("expenses.safety.tile.categories_sub"),
                tone: byCat("C") ? "danger" : unset ? "warning" : undefined,
              },
              { label: t("expenses.safety.tile.severe_mvcr"), value: rate(severe), sub: t("expenses.safety.tile.mvcr_sub", { count: severe, km: formatNumber(km) }), tone: severe ? "warning" : undefined },
              { label: t("expenses.safety.tile.total_mvcr"), value: rate(total), sub: t("expenses.safety.tile.mvcr_sub", { count: total, km: formatNumber(km) }) },
            ]}
          />
        </>
      );
    }
    case "petty_cash_summary": {
      // As on the Excel dashboard: requested, received and spent to date, and the balance in hand.
      let pq = supabase.from("petty_cash_requests").select("status, amount_requested_tzs, amount_received_tzs, amount_spent_tzs").is("deleted_at", null).limit(5000);
      if (range) pq = pq.gte("request_date", range.from).lte("request_date", range.to);
      const { data } = await pq;
      const rows = ((data ?? []) as { status: string; amount_requested_tzs: number; amount_received_tzs: number; amount_spent_tzs: number }[]).filter((r) => r.status !== "rejected" && r.status !== "draft");
      const sum = (k: "amount_requested_tzs" | "amount_received_tzs" | "amount_spent_tzs") => rows.reduce((s, r) => s + Number(r[k] ?? 0), 0);
      const received = sum("amount_received_tzs");
      const spent = sum("amount_spent_tzs");
      return (
        <>
        <ViewAllMenu items={[{ href: "/administration/petty-cash/transactions", label: t("admin.petty_cash.transactions") }]} />
        <SummaryDates label={when} />
        <HubSummary
          tiles={[
            { label: t("admin.petty_cash.total_requested"), value: formatTzs(sum("amount_requested_tzs")) },
            { label: t("admin.petty_cash.total_received"), value: formatTzs(received) },
            { label: t("admin.petty_cash.total_spent"), value: formatTzs(spent) },
            { label: t("admin.petty_cash.balance"), value: formatTzs(received - spent), sub: t("admin.petty_cash.balance_hint"), tone: received - spent < 0 ? "danger" : undefined },
          ]}
        />
        </>
      );
    }
    case "leave_balance_view": {
      const { data } = await supabase.from("v_leave_balances").select("*, employee:profiles(full_name)").order("balance_year", { ascending: false }).limit(500);
      const rows = (data ?? []) as Record<string, unknown>[];
      if (rows.length === 0) return null;
      return (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t("expenses.leave.balances.title")}</CardTitle>
            <CardDescription>{t("expenses.leave.balances.description")}</CardDescription>
          </CardHeader>
          <CardContent className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-muted-foreground">
                <tr>
                  <th className="py-1 pr-3">{t("expenses.leave.year")}</th>
                  <th className="py-1 pr-3">{t("expenses.leave.name")}</th>
                  <th className="py-1 pr-3 text-right">{t("expenses.leave.entitled")}</th>
                  <th className="py-1 pr-3 text-right">{t("expenses.leave.carried_over")}</th>
                  <th className="py-1 pr-3 text-right">{t("expenses.leave.taken")}</th>
                  <th className="py-1 text-right">{t("expenses.leave.balance")}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id as string} className="border-t">
                    <td className="py-1.5 pr-3">{r.balance_year as number}</td>
                    <td className="py-1.5 pr-3">{(r.employee as { full_name?: string } | null)?.full_name ?? ""}</td>
                    <td className="py-1.5 pr-3 text-right tabular-nums">{formatNumber(r.entitled_days as number, 1)}</td>
                    <td className="py-1.5 pr-3 text-right tabular-nums">{formatNumber(r.carried_over_days as number, 1)}</td>
                    <td className="py-1.5 pr-3 text-right tabular-nums">{formatNumber(r.days_taken as number, 0)}</td>
                    <td className="py-1.5 text-right font-medium tabular-nums">{formatNumber(r.balance_days as number, 1)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      );
    }
    default:
      return null;
  }
}
