import type { Option } from "@/lib/forms/schema";

/**
 * Driver training matrix (company HSE document "Motor Vehicle Crash Categories", Training Matrix).
 * Each driver has one or more driver categories; each training is required, if applicable, optional,
 * basic or not applicable for a category, and is valid for a number of months (null: once).
 * The trainings are the company's own (Settings > Company > Training matrix, table training_course_types).
 */
export const DRIVER_CATEGORIES = ["light_vehicle", "bus", "hgv", "tanker"] as const;
export type DriverCategory = (typeof DRIVER_CATEGORIES)[number];
export const DRIVER_CATEGORY_OPTIONS: Option[] = DRIVER_CATEGORIES.map((k) => ({ value: k, label: `driver_category.${k}` }));

/** The highest vehicle class a driver may drive (it is the driver's training matrix column). */
export const VEHICLE_CLASSES = ["light_vehicle", "bus", "hgv", "tanker"] as const;
export const VEHICLE_CLASS_OPTIONS: Option[] = VEHICLE_CLASSES.map((k) => ({ value: k, label: `vehicle_class.${k}` }));

/** M mandatory, A if applicable, O optional, B basic (basic fire), N not applicable. */
export type Need = "M" | "A" | "O" | "B" | "N";
export const NEEDS: Need[] = ["M", "A", "O", "B", "N"];

/** One training of the matrix. */
export type CourseType = {
  id?: string;
  code: string;
  name: string;
  /** Matrix column heading. */
  short: string;
  /** The document that proves it (the label of its attachment). */
  certificate: string;
  /** How often it is done, as the document gives it. */
  frequency: string;
  /** Months it stays valid; null: done once. */
  validity: number | null;
  needs: Record<DriverCategory, Need>;
  sortOrder: number;
};

export const TRAINING_COURSE_SELECT =
  "id, code, name, short_name, certificate, frequency, validity_months, need_light_vehicle, need_bus, need_hgv, need_tanker, sort_order";

const asNeed = (v: unknown): Need => (NEEDS.includes(v as Need) ? (v as Need) : "N");

/** A row of training_course_types as a training. */
export function courseFromRow(r: Record<string, unknown>): CourseType {
  const name = String(r.name ?? r.code ?? "");
  return {
    id: r.id as string | undefined,
    code: String(r.code ?? ""),
    name,
    short: String(r.short_name || name),
    certificate: String(r.certificate || `${name} certificate`),
    frequency: String(r.frequency ?? ""),
    validity: r.validity_months === null || r.validity_months === undefined || r.validity_months === "" ? null : Number(r.validity_months),
    needs: { light_vehicle: asNeed(r.need_light_vehicle), bus: asNeed(r.need_bus), hgv: asNeed(r.need_hgv), tanker: asNeed(r.need_tanker) },
    sortOrder: Number(r.sort_order ?? 0),
  };
}

const RANK: Record<Need, number> = { M: 5, B: 4, A: 3, O: 2, N: 1 };

/** What a driver needs of a training, from all their categories (the strongest need wins). */
export function needFor(course: CourseType, categories: readonly string[]): Need | null {
  const needs = categories.filter((c): c is DriverCategory => (DRIVER_CATEGORIES as readonly string[]).includes(c)).map((c) => course.needs[c]);
  if (needs.length === 0) return null;
  return needs.sort((a, b) => RANK[b] - RANK[a])[0]!;
}

/** Required: mandatory, or the basic level. */
export const isRequired = (n: Need | null) => n === "M" || n === "B";

/** The date a training done on `date` runs out (null when it is done once). */
export function expiryOf(months: number | null | undefined, date: string | null | undefined): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(date ?? ""));
  if (!months || !m) return null;
  return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1 + months, Number(m[3]))).toISOString().slice(0, 10);
}
