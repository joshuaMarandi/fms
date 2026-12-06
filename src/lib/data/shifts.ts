import { createClient } from "@/lib/supabase/server";
import { DEFAULT_SHIFTS, type CompanyShift, type MealAllowanceMode } from "@/lib/shifts";

/** The company's shifts, in order (the usual three when none are set), and how the meal allowance is paid. */
export async function loadCompanyShifts(companyId?: string | null): Promise<{ shifts: CompanyShift[]; mealAllowance: MealAllowanceMode }> {
  const supabase = await createClient();
  let q = supabase.from("company_shifts").select("code, name, time_from, time_to, break_from, break_to, allowance_tzs, sort_order").is("deleted_at", null).order("sort_order").order("time_from");
  if (companyId) q = q.eq("company_id", companyId);
  const [{ data }, { data: company }] = await Promise.all([
    q,
    companyId ? supabase.from("companies").select("settings").eq("id", companyId).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  const rows = ((data ?? []) as CompanyShift[]).map((s) => ({ ...s, allowance_tzs: s.allowance_tzs == null ? null : Number(s.allowance_tzs) }));
  const mode = ((company as { settings?: { meal_allowance?: string } } | null)?.settings?.meal_allowance ?? "typed") as MealAllowanceMode;
  return { shifts: rows.length ? rows : DEFAULT_SHIFTS, mealAllowance: ["per_shift", "none", "typed"].includes(mode) ? mode : "typed" };
}
