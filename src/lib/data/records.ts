"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getSession } from "@/lib/auth/session";
import type { Option, OptionSource } from "@/lib/forms/schema";
import { TRAINING_COURSE_SELECT } from "@/lib/training-matrix";
import { DEFAULT_SHIFTS } from "@/lib/shifts";
import { sendMessagesSoon, WORKFLOW_RPCS, WORKFLOW_TABLES } from "@/lib/messaging/soon";

export type ActionResult<T = unknown> = { ok: true; data: T } | { ok: false; error: string; hint?: string };

type PgError = { message: string; hint?: string | null; code?: string; details?: string | null };

function friendly(e: PgError): ActionResult<never> {
  const hint = e.hint ?? undefined;
  let message = e.message;
  if (e.code === "42501") message = e.message || "You do not have permission for this action.";
  if (e.code === "23505") message = "A record with the same unique value already exists.";
  if (e.code === "23503") message = e.details ? `Related record missing: ${e.details}` : "A related record is missing.";
  return { ok: false, error: message, hint };
}

const tableCache: { list: Set<string> | null; requests: Set<string>; at: number } = { list: null, requests: new Set(), at: 0 };

async function allowedTables() {
  if (tableCache.list && Date.now() - tableCache.at < 60_000) return tableCache.list;
  const supabase = await createClient();
  const { data } = await supabase.from("table_resources").select("table_name, is_request");
  const rows = (data ?? []) as { table_name: string; is_request: boolean | null }[];
  tableCache.list = new Set(rows.map((r) => r.table_name));
  tableCache.requests = new Set(rows.filter((r) => r.is_request).map((r) => r.table_name));
  tableCache.at = Date.now();
  return tableCache.list;
}

/** Requests are submitted on save (no draft step). Timesheets keep their own send-and-sign flow. */
const SUBMIT_ON_SAVE_EXCLUDED = new Set(["timesheets"]);

export type SaveInput = {
  table: string;
  id?: string | null;
  values: Record<string, unknown>;
  children?: { childTable: string; fk: string; rows: Record<string, unknown>[]; filter?: Record<string, string | number | boolean> }[];
  revalidate?: string[];
};

/** Insert or update a record plus its repeatable rows. RLS and triggers enforce permissions and rules. */
export async function saveRecord(input: SaveInput): Promise<ActionResult<{ id: string; sentAt?: string | null; submitted?: boolean; submitError?: string }>> {
  const tables = await allowedTables();
  if (!tables.has(input.table)) return { ok: false, error: `Unknown table ${input.table}` };
  for (const c of input.children ?? []) if (!tables.has(c.childTable)) return { ok: false, error: `Unknown table ${c.childTable}` };

  const supabase = await createClient();
  const values = { ...input.values };
  delete values.id;
  delete values.company_id;
  delete values.created_at;
  delete values.created_by;
  delete values.updated_at;
  delete values.updated_by;
  delete values.deleted_at;

  let id = input.id ?? null;
  if (id) {
    const { error } = await supabase.from(input.table).update(values).eq("id", id);
    if (error) return friendly(error);
  } else {
    const { data, error } = await supabase.from(input.table).insert(values).select("id").single();
    if (error) return friendly(error);
    id = (data as { id: string }).id;
  }

  for (const child of input.children ?? []) {
    let existingQuery = supabase.from(child.childTable).select("id").eq(child.fk, id);
    for (const [k, v] of Object.entries(child.filter ?? {})) existingQuery = existingQuery.eq(k, v);
    const { data: existing, error: exErr } = await existingQuery;
    if (exErr) return friendly(exErr);
    const keep = new Set(child.rows.map((r) => r.id).filter(Boolean) as string[]);
    const toDelete = (existing ?? []).map((r: { id: string }) => r.id).filter((x: string) => !keep.has(x));
    if (toDelete.length) {
      const { error } = await supabase.from(child.childTable).delete().in("id", toDelete);
      if (error) return friendly(error);
    }
    let seq = 1;
    for (const row of child.rows) {
      const r: Record<string, unknown> = { ...row, [child.fk]: id };
      if ("seq" in r || child.childTable === "km_log_trips") r.seq = seq;
      seq++;
      if (r.id) {
        const rid = r.id as string;
        delete r.id;
        const { error } = await supabase.from(child.childTable).update(r).eq("id", rid);
        if (error) return friendly(error);
      } else {
        delete r.id;
        const { error } = await supabase.from(child.childTable).insert(r);
        if (error) return friendly(error);
      }
    }
  }

  // Travel coordination: the database sends the pickup details when the company switch is on.
  let sentAt: string | null = null;
  if (input.table === "travel_movements") {
    const { data } = await supabase.rpc("travel_auto_send", { p_id: id });
    sentAt = (data as string | null) ?? null;
  }

  // A request goes straight to Submitted when it is saved as a draft (new) or after a rejection.
  let submitted = false;
  let submitError: string | undefined;
  if (tableCache.requests.has(input.table) && !SUBMIT_ON_SAVE_EXCLUDED.has(input.table)) {
    const { data: row } = await supabase.from(input.table).select("status").eq("id", id).maybeSingle();
    const status = (row as { status?: string } | null)?.status;
    if (status === "draft" || status === "rejected") {
      const { error } = await supabase.rpc("submit_request", { p_table: input.table, p_id: id });
      if (error) submitError = error.message;
      else submitted = true;
    }
  }

  for (const p of input.revalidate ?? []) revalidatePath(p);
  if (WORKFLOW_TABLES.has(input.table) || sentAt || submitted) await sendMessagesSoon();
  return { ok: true, data: { id: id!, sentAt, submitted, submitError } };
}

/** Soft delete: sets deleted_at; the database checks the delete permission. */
export async function deleteRecord(table: string, id: string, revalidate: string[] = []): Promise<ActionResult<null>> {
  const tables = await allowedTables();
  if (!tables.has(table)) return { ok: false, error: `Unknown table ${table}` };
  const supabase = await createClient();
  const { error } = await supabase.from(table).update({ deleted_at: new Date().toISOString() }).eq("id", id);
  if (error) return friendly(error);
  for (const p of revalidate) revalidatePath(p);
  return { ok: true, data: null };
}

/** Generic RPC call with friendly errors. */
export async function callRpc<T = unknown>(fn: string, args: Record<string, unknown>, revalidate: string[] = []): Promise<ActionResult<T>> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc(fn, args);
  if (error) return friendly(error);
  for (const p of revalidate) revalidatePath(p);
  if (WORKFLOW_RPCS.has(fn)) await sendMessagesSoon();
  return { ok: true, data: data as T };
}

export type LoadedOptions = Partial<Record<OptionSource, (Option & Record<string, unknown>)[]>>;

/** Loads dropdown options for the given sources (RLS filters what the user may see). */
export async function loadOptions(sources: OptionSource[]): Promise<LoadedOptions> {
  const supabase = await createClient();
  const out: LoadedOptions = {};
  await Promise.all(
    sources.map(async (s) => {
      switch (s) {
        case "vehicles": {
          // A driver chooses from the company's vehicles (no Fleet rights needed), with each one's last km.
          if ((await getSession())?.profile.driver_id) {
            const { data } = await supabase.rpc("driver_vehicle_choices");
            out.vehicles = ((data ?? []) as Record<string, unknown>[]).map((v) => ({ ...v, value: v.id as string, label: `${v.registration} (${v.make} ${v.model})` }));
            break;
          }
          const [{ data }, { data: activity }] = await Promise.all([
            supabase.from("vehicles").select("id, registration, make, model, odometer_km, fuel_tank_capacity_l, target_km_per_l, yom, owner_name, status, engine_type").is("deleted_at", null).order("registration"),
            supabase.from("v_vehicle_activity").select("vehicle_id, last_km_end, last_km_destination, last_fuel_odometer, last_fuel_filled"),
          ]);
          const act = new Map(((activity ?? []) as Record<string, unknown>[]).map((a) => [a.vehicle_id as string, a]));
          out.vehicles = (data ?? []).map((v: Record<string, unknown>) => ({
            ...v,
            last_km_end: act.get(v.id as string)?.last_km_end ?? null,
            last_km_destination: act.get(v.id as string)?.last_km_destination ?? null,
            last_fuel_odometer: act.get(v.id as string)?.last_fuel_odometer ?? null,
            last_fuel_filled: act.get(v.id as string)?.last_fuel_filled ?? null,
            value: v.id as string,
            label: `${v.registration} (${v.make} ${v.model})`,
          }));
          break;
        }
        case "drivers": {
          const { data } = await supabase.from("drivers").select("id, full_name, phone, employer, employment_number, job_title, department, profile_id, sex, date_of_birth, years_driving").is("deleted_at", null).eq("is_active", true).order("full_name");
          out.drivers = (data ?? []).map((d: Record<string, unknown>) => ({ ...d, value: d.id as string, label: d.full_name as string }));
          break;
        }
        case "sites": {
          const { data } = await supabase.from("sites").select("id, name, region").is("deleted_at", null).order("name");
          out.sites = (data ?? []).map((x: Record<string, unknown>) => ({ ...x, value: x.id as string, label: x.name as string }));
          break;
        }
        case "profiles": {
          const { data } = await supabase.from("profiles").select("id, full_name, email, phone, job_title, department, employment_number, employer, driver_id, sex").eq("is_active", true).order("full_name");
          out.profiles = (data ?? []).map((x: Record<string, unknown>) => ({ ...x, value: x.id as string, label: x.full_name as string }));
          break;
        }
        case "leave_categories": {
          // Leave settings: days a year, who may take it, whether it can still be chosen.
          const { data } = await supabase.from("leave_categories").select("id, name, counts_against_balance, days_entitled, applies_to, is_active, sort_order").is("deleted_at", null).order("sort_order").order("name");
          out.leave_categories = (data ?? []).map((x: Record<string, unknown>) => ({ ...x, days_entitled: Number(x.days_entitled), value: x.id as string, label: x.name as string }));
          break;
        }
        case "leave_usage": {
          // Days of each leave type per person and year: total, used (approved) and waiting (sent).
          const { data } = await supabase.rpc("leave_usage");
          out.leave_usage = ((data ?? []) as Record<string, unknown>[]).map((x) => ({
            ...x,
            total_days: Number(x.total_days),
            used_days: Number(x.used_days),
            pending_days: Number(x.pending_days),
            value: `${x.employee_id}:${x.category_id}:${x.year}`,
            label: "",
          }));
          break;
        }
        case "roles": {
          const { data } = await supabase.from("roles").select("id, name, is_system, is_owner, is_admin, company_id").order("name");
          out.roles = (data ?? []).map((x: Record<string, unknown>) => ({ ...x, value: x.id as string, label: x.name as string }));
          break;
        }
        case "companies": {
          const { data } = await supabase.from("companies").select("id, name").is("deleted_at", null).order("name");
          out.companies = (data ?? []).map((x: Record<string, unknown>) => ({ ...x, value: x.id as string, label: x.name as string }));
          break;
        }
        case "petty_cash_requests": {
          // Petty cash that can be spent: approved, with its proof of payment.
          const { data } = await supabase.from("petty_cash_requests").select("id, request_date, requester_name, purpose, amount_approved_tzs, amount_received_tzs, balance_tzs").is("deleted_at", null).eq("status", "approved").order("request_date", { ascending: false }).limit(200);
          out.petty_cash_requests = (data ?? []).map((x: Record<string, unknown>) => ({ ...x, value: x.id as string, label: `${x.request_date} ${x.requester_name ?? ""}${x.purpose ? ` · ${x.purpose}` : ""}` }));
          break;
        }
        case "wash_categories": {
          // The company's wash categories and prices (kept in Company settings).
          const { data } = await supabase.from("wash_prices").select("id, category, name, price_tzs, sort_order").is("deleted_at", null).order("sort_order").order("name");
          out.wash_categories = (data ?? []).map((x: Record<string, unknown>) => ({ ...x, value: x.category as string, label: (x.name as string) ?? (x.category as string) }));
          break;
        }
        case "training_courses": {
          // The company's trainings (Company settings > Training matrix).
          const { data } = await supabase.from("training_course_types").select(TRAINING_COURSE_SELECT).is("deleted_at", null).order("sort_order").order("name");
          out.training_courses = (data ?? []).map((x: Record<string, unknown>) => ({ ...x, value: x.code as string, label: x.name as string }));
          break;
        }
        case "company_shifts": {
          // The company's shifts (Company settings), the usual three when none are set; the record keeps the text.
          const { data } = await supabase.from("company_shifts").select("code, name, time_from, time_to, sort_order").is("deleted_at", null).order("sort_order").order("time_from");
          const hm = (x: unknown) => String(x ?? "").slice(0, 5);
          const list = (data?.length ? data : DEFAULT_SHIFTS) as { name: string; time_from: string | null; time_to: string | null }[];
          out.company_shifts = list.map((x) => {
            const label = x.time_from && x.time_to ? `${x.name} ${hm(x.time_from)} - ${hm(x.time_to)}` : x.name;
            return { ...x, value: label, label };
          });
          break;
        }
        case "rental_companies": {
          // Companies we hire vehicles from (Vehicle rentals > Settings).
          const { data } = await supabase.from("rental_companies").select("id, name").is("deleted_at", null).order("name");
          out.rental_companies = (data ?? []).map((x: Record<string, unknown>) => ({ ...x, value: x.id as string, label: x.name as string }));
          break;
        }
        case "rental_rate_cards": {
          // One rate card per rental company and vehicle type: a rental's rates start from it.
          const { data } = await supabase.from("rental_rate_cards").select("*").is("deleted_at", null).order("vehicle_type");
          out.rental_rate_cards = (data ?? []).map((x: Record<string, unknown>) => ({ ...x, value: x.vehicle_type as string, label: x.vehicle_type as string }));
          break;
        }
        case "wash_providers": {
          // Car wash service providers (Company settings); the request keeps the name.
          const { data } = await supabase.from("service_providers").select("id, name, phone").eq("service_type", "car_wash").is("deleted_at", null).order("name");
          out.wash_providers = (data ?? []).map((x: Record<string, unknown>) => ({ ...x, value: x.name as string, label: x.name as string }));
          break;
        }
        case "fuel_requests": {
          const { data } = await supabase.from("fuel_requests").select("id, request_date, vehicle_id, driver_id, fuel_required_l, approved_l, status, previous_odometer, current_odometer").is("deleted_at", null).in("status", ["approved", "submitted"]).order("request_date", { ascending: false }).limit(200);
          out.fuel_requests = (data ?? []).map((x: Record<string, unknown>) => ({ ...x, value: x.id as string, label: `${x.request_date} (${x.fuel_required_l} L)` }));
          break;
        }
      }
    }),
  );
  return out;
}
