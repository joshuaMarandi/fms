/**
 * The rotating block roster: the company's shifts in order, then OFF, each for a block of days (7 by
 * default). With Day, Noon and Night: Day -> Noon -> Night -> OFF.
 */
export const PATTERN = ["day", "noon", "night", "off"] as const;
/** A shift code of the company, or OFF, standby, leave or sick. */
export type Shift = string;
export const NOT_WORKING = ["off", "leave", "sick", "standby"] as const;

/** The rotation for the company's shifts (codes in order), ending with OFF. */
export const patternOf = (codes: string[]) => [...codes, "off"];

export type RosterSettings = {
  id: string | null;
  cycle_start: string;
  block_days: number;
  day_from: string;
  day_to: string;
  noon_from: string;
  noon_to: string;
  night_from: string;
  night_to: string;
  /** The rotation: the company's shift codes in order, then "off". */
  pattern: string[];
};

export type RosterMember = {
  id: string;
  team: string;
  driver_id: string | null;
  person_name: string;
  employment_id: string | null;
  role: "driver" | "coordinator";
  start_phase: number;
  sort_order: number;
};

export type RosterException = { id: string; member_id: string; roster_date: string; shift: Shift; notes: string | null };

const DAY = 86_400_000;
export const toDay = (iso: string) => Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)));
export const fromDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);
export const addDays = (iso: string, n: number) => fromDay(toDay(iso) + n * DAY);
export const daysBetween = (a: string, b: string) => Math.round((toDay(b) - toDay(a)) / DAY);

/** The shift the cycle gives this person on this date. */
export function cycleShift(member: Pick<RosterMember, "start_phase">, date: string, s: Pick<RosterSettings, "cycle_start" | "block_days"> & { pattern?: string[] }): string {
  const pattern = s.pattern?.length ? s.pattern : [...PATTERN];
  const n = pattern.length;
  const block = Math.floor(daysBetween(s.cycle_start, date) / s.block_days);
  const i = (((member.start_phase + block) % n) + n) % n;
  return pattern[i]!;
}

/** First day of the cycle that contains `date` (a cycle is one block per shift, plus OFF). */
export function cycleStartFor(date: string, s: Pick<RosterSettings, "cycle_start" | "block_days"> & { pattern?: string[] }) {
  const len = s.block_days * (s.pattern?.length || 4);
  const k = Math.floor(daysBetween(s.cycle_start, date) / len);
  return addDays(s.cycle_start, k * len);
}
