import type { FormSchema, Option, OptionSource } from "@/lib/forms/schema";
import type { LoadedOptions } from "@/lib/data/records";
import type { ApprovalExtraField } from "@/components/patterns/approval-panel";

export type ColumnType = "text" | "number" | "tzs" | "date" | "datetime" | "time" | "status" | "reminder" | "reminder_date" | "bool" | "tags" | "km" | "litres" | "hours" | "label" | "actions" | "action_required" | "action_taken" | "items" | "multiline" | "docs" | "discrepancy" | "lines" | "sent";

export type ColumnSpec = {
  /** Dot path into the row (joins come back nested, for example vehicle.registration) */
  key: string;
  /** Column id when several columns read the same key (for example lines). Defaults to key. */
  id?: string;
  /**
   * type "lines": the key holds a list (see ListDef.lines); each item is shown on its own line, one under
   * another, so the lines of the columns reading the same list stay level with each other.
   */
  line?: { key: string; type?: ColumnType; options?: Option[]; digits?: number; /** i18n key shown when the value is empty. */ empty?: string };
  /** i18n key */
  header: string;
  type?: ColumnType;
  /** For tags and label: value to label-key mapping */
  options?: Option[];
  digits?: number;
  hidden?: boolean;
  /** Each value on one line, however long (for example traveller names). */
  nowrap?: boolean;
  /** A header that depends on the rows shown (i18n key), for example Flight No or Train No. */
  headerBy?: (rows: Record<string, unknown>[]) => string;
  sortable?: boolean;
};

export type ListDef = {
  select: string;
  columns: ColumnSpec[];
  searchKeys?: string[];
  statusColumn?: string;
  orderBy?: { column: string; ascending?: boolean };
  /** Second order, for rows with the same orderBy value (such as two on one day: the newest saved first). */
  thenBy?: { column: string; ascending?: boolean };
  /** With landOn: the date the top bar's dates filter on, when it is not a column of the list. */
  dateKey?: string;
  /** Adds the previous record's date per group (for example the vehicle's previous inspection) as `as`. */
  previous?: { group: string; date: string; as: string };
  /** Extra equality filters applied to the list query */
  eq?: Record<string, string | number | boolean>;
  /** Extra "one of" filters applied to the list query (for example only approved requests). */
  in?: Record<string, string[]>;
  /** Extra values worked out from each row on the server (for example km start from the trips). */
  derive?: (row: Record<string, unknown>) => Record<string, unknown>;
  /**
   * One row per person: only the newest record of each value of this field (after derive) is listed,
   * with records_count; the others are opened from inside the record.
   */
  latestPer?: string;
  /** With latestPer on a page with dates: only the chosen dates count (one row per person in that period). */
  latestInRange?: boolean;
  /** With latestPer: list fields (arrays) joined over all the person's records, for example every course done. */
  latestMerge?: string[];
  /** With latestPer: number fields added up over all the person's records, as <field>_total (for example the cost of every wash). */
  latestSum?: string[];
  /** With latestPer: the person's newest row with one of these values (for example still waiting) is
   *  the one shown, before their newest row of any kind; those people come first. */
  latestPrefer?: { column: string; values: string[] };
  /**
   * A list field shown as lines (columns of type "lines"): items marked deleted are left out, one item per
   * value of uniqueBy is kept (the first after sorting), sorted by sortBy. docs: each item's documents,
   * from the record it belongs to (parentKey), those with the item's label when it has any.
   */
  lines?: {
    field: string;
    sortBy: string;
    descending?: boolean;
    uniqueBy?: string;
    docs?: { table: string; parentKey: string; label?: (item: Record<string, unknown>) => string };
  };
  /**
   * The list the "lines" columns read: an export gives each of its items a row of its own, the record's
   * other values repeated beside it (those in totals on its first row only).
   */
  exportLines?: string;
  /** Columns in TZS added up in a Total row under the table and at the end of its exports. */
  totals?: string[];
  /** Columns (by id) kept in the table inside one vehicle's month; the others are hidden there. */
  compactColumns?: string[];
  /** "All details" view: every field of every record in one table. */
  detailColumns?: ColumnSpec[];
  /** Select used by the "All details" view (defaults to select). */
  detailSelect?: string;
  /** Keep the vehicle column when the records of one vehicle are shown. */
  keepVehicleColumn?: boolean;
  /** A file type kept on the vehicle (label key) to show on these records, matched by date. */
  vehicleDocLabel?: string;
};

export type ModuleDef = {
  /** Resource key; also the registry key */
  key: string;
  path: string;
  resource: string;
  table: string;
  title: string;
  description: string;
  newLabel: string;
  schema: FormSchema;
  list: ListDef;
  optionSources: OptionSource[];
  titleOf: (row: Record<string, unknown>) => string;
  isRequest?: boolean;
  /** Records are written elsewhere (for example fuel cost from the fuel log): no Add button here. */
  viewOnly?: boolean;
  /** Records that are changed elsewhere (for example a misc expense from petty cash): read only, no Edit or Delete. */
  lockedWhen?: (row: Record<string, unknown>) => boolean;
  /** Where a record opens and is edited, when that is another page (defaults to path). */
  recordPath?: string;
  approvalExtra?: (options: LoadedOptions, record: Record<string, unknown>) => ApprovalExtraField[];
  /** Name of a custom detail block rendered under the form (see modules/extras.tsx) */
  detailExtra?: string;
  /** A custom block above a saved record's form (for example the leave plan summary). */
  detailTop?: string;
  /** A custom block above a new record's form, given the values it opens with (for example the driver). */
  newExtra?: string;
  /** A custom block under the decision card (requests), for example a button opening related records. */
  sideExtra?: string;
  /** Data added to a loaded record on the server (for example documents for a table's rows). */
  enrich?: string;
  /** false: no Documents column in the list (one is added when the form has documents). */
  listDocs?: false;
  /** Name of a custom block rendered above the list (see modules/extras.tsx) */
  listExtra?: string;
  /**
   * The list opens on the current month (records kept by month) or on today (records kept by day),
   * with that choice first in the date filter; other dates, or any date, from the filter.
   */
  landOn?: "month" | "day";
  exportName: string;
  /** Values every record of this module carries (for example kind: internal), saved with the form. */
  fixed?: Record<string, unknown>;
  /** Starting values of a new record (the person can change them). */
  defaults?: Record<string, unknown>;
  /** Request rows stay editable only in these statuses */
  editableStatuses?: string[];
  /** Other words for some statuses in the list and its filter (for example approved: "status.verified"). */
  statusLabels?: Record<string, string>;
};
