/**
 * The timesheet summary of one employee's month (the columns of the Excel summary tab). Plain code
 * (no app imports) so the tests run it as is.
 */
import { splitHours } from "./timesheet-hours.ts";

export type TsDay = {
  work_date: string;
  day_type: string;
  shift: string | null;
  time_in: string | null;
  break_from: string | null;
  break_to: string | null;
  time_out: string | null;
  total_hours: number | null;
  overtime_hours: number | null;
  special_overtime_hours: number | null;
};
export type TsEmployee = {
  key: string;
  name: string;
  position: string;
  employmentNumber: string;
  days: TsDay[];
  /** Approved leave days of the month not recorded on the timesheet: date and leave category. */
  leave: { date: string; category: string }[];
};


const num = (v: unknown) => (v === null || v === undefined || v === "" ? 0 : Number(v) || 0);
const weekday = (iso: string) => new Date(`${iso}T12:00:00Z`).getUTCDay();
const isWeekend = (iso: string) => [0, 6].includes(weekday(iso));

/** One day's hours: worked, day/night split, overtime. */
export function hoursOf(d: TsDay) {
  const split = splitHours(d);
  return { total: num(d.total_hours) || split.total, night: split.night, day: split.day, ot: num(d.overtime_hours), special: num(d.special_overtime_hours) };
}

/** The summary line of one employee (the columns of the summary tab). */
export function summaryOf(e: TsEmployee) {
  let normalDays = 0;
  let holidayDays = 0;
  let nightDays = 0;
  let normalOt = 0;
  let holidayOt = 0;
  let nightHours = 0;
  let mealDays = 0;
  let offDayHours = 0;
  for (const d of e.days) {
    const h = hoursOf(d);
    const worked = h.total > 0;
    const night = worked && h.night > 0 && h.night >= h.day;
    if (worked && d.day_type === "work") normalDays++;
    if (worked && d.day_type === "public_holiday") holidayDays++;
    if (night) nightDays++;
    if (d.day_type === "public_holiday") holidayOt += h.ot + h.special;
    else normalOt += h.ot;
    nightHours += h.night;
    // Meal allowance: every night day and every weekend day worked (each day once).
    if (worked && (night || isWeekend(d.work_date))) mealDays++;
    if (worked && d.day_type === "rest") offDayHours += h.total;
  }
  return { normalDays, holidayDays, nightDays, normalOt, holidayOt, nightHours, mealDays, offDayHours };
}

