/**
 * The company's shifts (Settings, Company, Shifts): how many, their names and times with the rest
 * break, and the meal allowance of each. Mirrors public.company_shifts. Used by the roster rotation
 * and the timesheet.
 */
export type CompanyShift = {
  code: string;
  name: string;
  time_from: string;
  time_to: string;
  break_from: string | null;
  break_to: string | null;
  allowance_tzs: number | null;
  sort_order: number;
};

/** How the meal allowance is paid: each shift's amount, none, or typed on each day. */
export type MealAllowanceMode = "per_shift" | "none" | "typed";

/** Used when a company has no shifts yet. */
export const DEFAULT_SHIFTS: CompanyShift[] = [
  { code: "day", name: "Day", time_from: "06:00", time_to: "14:00", break_from: "10:00", break_to: "11:00", allowance_tzs: null, sort_order: 1 },
  { code: "noon", name: "Noon", time_from: "14:00", time_to: "22:00", break_from: "18:00", break_to: "19:00", allowance_tzs: null, sort_order: 2 },
  { code: "night", name: "Night", time_from: "22:00", time_to: "06:00", break_from: "02:00", break_to: "03:00", allowance_tzs: null, sort_order: 3 },
];

const hhmm = (v: string | null | undefined) => (v ? String(v).slice(0, 5) : "");

/** A shift's times as the timesheet's day fields. */
export function shiftTimes(s: CompanyShift | undefined): { time_in: string; break_from: string; break_to: string; time_out: string } {
  return { time_in: hhmm(s?.time_from), break_from: hhmm(s?.break_from), break_to: hhmm(s?.break_to), time_out: hhmm(s?.time_to) };
}

/** The name of a shift (its code when the company no longer has it). */
export function shiftName(code: string | null | undefined, shifts: CompanyShift[]): string {
  if (!code) return "";
  return shifts.find((s) => s.code === code)?.name ?? code.charAt(0).toUpperCase() + code.slice(1);
}

/** "Day 06:00–14:00" */
export const shiftLabel = (s: CompanyShift) => `${s.name} (${hhmm(s.time_from)}–${hhmm(s.time_to)})`;

/** A code from a name: "Late night" -> "late_night". */
export function shiftCode(name: string, taken: string[]): string {
  let base = name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 20) || "shift";
  if (!/^[a-z]/.test(base)) base = `s_${base}`;
  if (["off", "standby", "leave", "sick"].includes(base)) base = `${base}_shift`;
  let code = base;
  for (let i = 2; taken.includes(code); i++) code = `${base}_${i}`;
  return code;
}

/** Colours for shifts on the roster, in order (OFF and the rest have their own). */
export const SHIFT_COLOURS = [
  "bg-[#fff2cc] text-[#7f6000]",
  "bg-[#fde3d4] text-[#8a3b12]",
  "bg-[#dfe7f7] text-[#24407a]",
  "bg-[#e2efda] text-[#375623]",
  "bg-[#ede1f5] text-[#5b2c83]",
  "bg-[#dbeef4] text-[#1d5a6b]",
];
