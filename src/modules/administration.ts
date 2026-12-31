import type { ColumnSpec, ModuleDef } from "./types";
import type { Field, Option } from "@/lib/forms/schema";
import { t } from "@/i18n";
import { pickupLeadHours, terminalOptions, TRANSPORT_MODES } from "@/lib/travel";

/** Fleet administration: roster, outstation allowance and petty cash (timesheet and leave live in expenses.ts). */

const SHIFTS: Option[] = ["day", "night", "standby", "off"].map((k) => ({ value: k, label: `admin.roster.shift.${k}` }));

export const fleetRoster: ModuleDef = {
  key: "expenses.admin.roster",
  path: "/administration/roster",
  resource: "expenses.admin.roster",
  table: "fleet_rosters",
  title: "admin.roster.title",
  description: "admin.roster.description",
  newLabel: "admin.roster.new",
  exportName: "fleet-roster",
  optionSources: ["vehicles", "drivers", "sites"],
  titleOf: (r) => `${(r.driver as { full_name?: string } | undefined)?.full_name ?? ""} ${r.roster_date ?? ""}`.trim(),
  schema: {
    table: "fleet_rosters",
    resource: "expenses.admin.roster",
    sections: [
      {
        fields: [
          { name: "roster_date", label: "common.date", control: "date", required: true },
          { name: "shift", label: "admin.roster.shift", control: "radio", inline: true, required: true, options: SHIFTS },
          { name: "driver_id", label: "inspections.driver", control: "select", source: "drivers", required: true },
          { name: "vehicle_id", label: "inspections.vehicle", control: "select", source: "vehicles" },
          { name: "site_id", label: "fleet.site", control: "select", source: "sites" },
          { name: "time_from", label: "daily_use.trips.time_from", control: "time" },
          { name: "time_to", label: "daily_use.trips.time_to", control: "time" },
          { name: "notes", label: "common.notes", control: "textarea" },
        ],
      },
    ],
  },
  list: {
    select: "*, driver:drivers(full_name), vehicle:vehicles(registration), site:sites(name)",
    orderBy: { column: "roster_date", ascending: false },
    searchKeys: ["driver.full_name", "vehicle.registration", "site.name"],
    statusColumn: "shift",
    columns: [
      { key: "roster_date", header: "common.date", type: "date" },
      { key: "shift", header: "admin.roster.shift", type: "label", options: SHIFTS },
      { key: "driver.full_name", header: "inspections.driver" },
      { key: "vehicle.registration", header: "fleet.reg" },
      { key: "site.name", header: "fleet.site" },
      { key: "time_from", header: "daily_use.trips.time_from", type: "time" },
      { key: "time_to", header: "daily_use.trips.time_to", type: "time" },
      { key: "notes", header: "common.notes", type: "multiline", sortable: false },
    ],
  },
};

/** Outstation allowance (company Excel format): allowance = total days x DSA, plus other expenses. */
export const outstationAllowances: ModuleDef = {
  key: "expenses.admin.outstation",
  path: "/administration/outstation",
  landOn: "month",
  resource: "expenses.admin.outstation",
  table: "outstation_requests",
  title: "admin.outstation.title",
  description: "admin.outstation.description",
  newLabel: "admin.outstation.new",
  exportName: "outstation-allowance",
  optionSources: ["vehicles", "drivers"],
  isRequest: true,
  editableStatuses: ["draft", "rejected"],
  // Approved by the fleet manager, finally approved by the HOD, then emailed to finance.
  listExtra: "outstation_summary",
  // Under the decision: View all driver allowances (this driver's totals and every allowance).
  sideExtra: "outstation_driver",
  titleOf: (r) => `${(r.driver as { full_name?: string } | undefined)?.full_name ?? ""} ${r.location ?? ""}`.trim(),
  schema: {
    table: "outstation_requests",
    resource: "expenses.admin.outstation",
    isRequest: true,
    sections: [
      {
        title: "admin.outstation.allowance",
        fields: [
          { name: "date_from", label: "admin.outstation.date_from", control: "date", required: true },
          { name: "date_to", label: "admin.outstation.date_to", control: "date", required: true },
          { name: "return_date", label: "admin.outstation.return_date", control: "date" },
          { name: "description", label: "admin.outstation.description_field", control: "textarea" },
          { name: "driver_id", label: "inspections.driver", control: "select", source: "drivers", required: true },
          {
            name: "driver_phone",
            label: "admin.outstation.phone",
            control: "auto",
            format: "text",
            compute: (v, ctx) => ((ctx.options.drivers ?? []).find((d) => d.value === v.driver_id)?.phone as string) ?? "",
          },
          { name: "vehicle_id", label: "inspections.vehicle", control: "select", source: "vehicles" },
          { name: "location", label: "admin.outstation.location", control: "text", required: true },
          {
            name: "total_days",
            label: "admin.outstation.total_days",
            control: "number",
            min: 0,
            integer: true,
            required: true,
            prefill: {
              deps: ["date_from", "date_to"],
              compute: (v) => (v.date_from && v.date_to ? Math.max(0, Math.round((new Date(v.date_to as string).getTime() - new Date(v.date_from as string).getTime()) / 86400000) + 1) : undefined),
            },
          },
          { name: "dsa_tzs", label: "admin.outstation.dsa", control: "number", min: 0, unit: "TZS", required: true },
          {
            name: "allowance_tzs",
            label: "admin.outstation.total_1",
            control: "auto",
            format: "tzs",
            compute: (v) => (v.total_days === "" || v.total_days == null || v.dsa_tzs === "" || v.dsa_tzs == null ? null : Number(v.total_days) * Number(v.dsa_tzs)),
          },
        ],
      },
      {
        title: "admin.outstation.other_expenses",
        fields: [
          {
            name: "items",
            label: "admin.outstation.other_expenses",
            control: "rows",
            childTable: "outstation_expense_items",
            fk: "outstation_request_id",
            addLabel: "admin.outstation.add_item",
            // A table (each line added in a dialog), so the totals sit under the Amount column.
            dialog: true,
            fields: [
              { name: "description", label: "admin.outstation.item_description", control: "text", required: true },
              { name: "quantity", label: "expenses.misc.quantity", control: "number", min: 0, step: 0.01, required: true },
              { name: "unit", label: "expenses.misc.unit", control: "text" },
              { name: "unit_price_tzs", label: "expenses.misc.unit_price", control: "number", min: 0, unit: "TZS", required: true },
              { name: "amount_tzs", label: "expenses.misc.amount", control: "auto", format: "tzs", compute: (v) => (v.quantity === "" || v.unit_price_tzs === "" ? null : Number(v.quantity) * Number(v.unit_price_tzs)) },
            ],
            defaultRow: () => ({ description: "", quantity: 1, unit: "", unit_price_tzs: "" }),
            // The other expenses, then the total outstation cost (allowance + other expenses) in bold, in the amount column.
            totals: [
              { label: "admin.outstation.total_2", format: "tzs", compute: (rows) => rows.reduce((s, r) => s + (Number(r.quantity) || 0) * (Number(r.unit_price_tzs) || 0), 0) },
              {
                label: "admin.outstation.total_cost",
                format: "tzs",
                strong: true,
                compute: (rows, v) => (Number(v.total_days) || 0) * (Number(v.dsa_tzs) || 0) + rows.reduce((s, r) => s + (Number(r.quantity) || 0) * (Number(r.unit_price_tzs) || 0), 0),
              },
            ],
          },
          // Recorded by finance from the payment email link, with the proof of payment.
          { name: "amount_paid_tzs", label: "admin.outstation.amount_paid", control: "auto", format: "tzs", compute: (v) => (v.amount_paid_tzs === "" || v.amount_paid_tzs == null ? null : Number(v.amount_paid_tzs)) },
          { name: "confirmation", label: "admin.outstation.requester_signature", control: "signature", required: true },
        ],
      },
    ],
  },
  list: {
    select: "*, driver:drivers(full_name, phone), vehicle:vehicles(registration)",
    orderBy: { column: "date_from", ascending: false },
    searchKeys: ["driver.full_name", "location", "description", "status"],
    statusColumn: "status",
    // One row per driver: the latest allowance; the others are in View all driver allowances.
    latestPer: "driver_id",
    columns: [
      { key: "date_from", header: "admin.outstation.date_from", type: "date" },
      { key: "date_to", header: "admin.outstation.date_to", type: "date" },
      { key: "driver.full_name", header: "inspections.driver" },
      { key: "total_cost_tzs", header: "admin.outstation.total_cost", type: "tzs" },
      { key: "amount_paid_tzs", header: "admin.outstation.amount_paid", type: "tzs" },
      { key: "records_count", header: "admin.outstation.allowances_count", type: "number", digits: 0 },
      { key: "status", header: "common.status", type: "status" },
    ],
  },
};

/** Petty cash request and reconciliation (company Excel format). */
export const pettyCash: ModuleDef = {
  key: "expenses.admin.petty_cash",
  path: "/administration/petty-cash",
  landOn: "month",
  resource: "expenses.admin.petty_cash",
  table: "petty_cash_requests",
  title: "admin.petty_cash.title",
  description: "admin.petty_cash.description",
  newLabel: "admin.petty_cash.new",
  exportName: "petty-cash",
  optionSources: [],
  isRequest: true,
  // Approved by the fleet manager (the amount) and the HOD, then emailed to finance, who give the money
  // and upload the proof of payment from the email link; each spend is a transaction of its own.
  editableStatuses: ["draft", "rejected", "approved"],
  listExtra: "petty_cash_summary",
  // Under the decision: the HOD's check of the transactions when the balance is low, and View all
  // transactions (the totals, every spend, and Add transaction).
  sideExtra: "petty_cash_transactions",
  approvalExtra: (_options, record) => [{ name: "amount_approved", label: t("admin.petty_cash.amount_approved"), control: "number", required: true, defaultValue: (record.amount_requested_tzs as number | null) ?? "" }],
  titleOf: (r) => `${r.requester_name ?? ""} ${r.request_date ?? ""}`.trim(),
  schema: {
    table: "petty_cash_requests",
    resource: "expenses.admin.petty_cash",
    isRequest: true,
    creatorEditsDraft: true,
    sections: [
      {
        title: "admin.petty_cash.request",
        fields: [
          { name: "request_date", label: "common.date", control: "date", required: true },
          { name: "requester_name", label: "admin.petty_cash.requester", control: "auto", format: "text", compute: (v, ctx) => (v.requester_name as string) || ctx.session.fullName },
          { name: "position", label: "admin.petty_cash.position", control: "text", description: "admin.petty_cash.from_profile" },
          { name: "purpose", label: "admin.petty_cash.purpose", control: "textarea" },
          { name: "amount_requested_tzs", label: "admin.petty_cash.amount_requested", control: "number", min: 0, unit: "TZS", required: true },
          { name: "confirmation", label: "admin.petty_cash.requester_signature", control: "signature", required: true },
        ],
      },
      {
        title: "admin.petty_cash.given_title",
        description: "admin.petty_cash.given_description",
        // Finance fills this in when paying, after the approval: not part of the request.
        showWhenSaved: { field: "status", in: ["approved", "completed"] },
        fields: [
          { name: "amount_received_tzs", label: "admin.petty_cash.amount_received", control: "number", min: 0, unit: "TZS", description: "admin.petty_cash.received_hint" },
          { name: "proof", label: "admin.petty_cash.doc.proof_of_payment", control: "file", bucket: "forms", labels: ["admin.petty_cash.doc.proof_of_payment"] },
        ],
      },
    ],
  },
  list: {
    select: "*",
    orderBy: { column: "request_date", ascending: false },
    searchKeys: ["requester_name", "position", "purpose", "status"],
    statusColumn: "status",
    // One row per person: the latest petty cash; the others are in View all petty cash.
    derive: (r) => ({ person_key: (r.requester_id as string | null) ?? String(r.requester_name ?? "").trim().toLowerCase() }),
    latestPer: "person_key",
    columns: [
      { key: "request_date", header: "common.date", type: "date" },
      { key: "requester_name", header: "admin.petty_cash.requester" },
      { key: "records_count", header: "admin.petty_cash.requests_count", type: "number", digits: 0 },
      { key: "position", header: "admin.petty_cash.position" },
      { key: "amount_requested_tzs", header: "admin.petty_cash.amount_requested", type: "tzs" },
      { key: "amount_approved_tzs", header: "admin.petty_cash.amount_approved", type: "tzs" },
      { key: "amount_received_tzs", header: "admin.petty_cash.amount_received", type: "tzs" },
      { key: "amount_spent_tzs", header: "admin.petty_cash.amount_spent", type: "tzs" },
      { key: "balance_tzs", header: "admin.petty_cash.balance", type: "tzs" },
      { key: "status", header: "common.status", type: "status" },
    ],
  },
};

// ---------------------------------------------------------------- travel coordination

const timeMinus = (time: unknown, hours: number) => {
  const m = /^(\d{2}):(\d{2})/.exec(String(time ?? ""));
  if (!m) return undefined;
  const total = (((Number(m[1]) * 60 + Number(m[2]) - Math.round(hours * 60)) % 1440) + 1440) % 1440;
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
};
const busTerminal = (v: Record<string, unknown>) => {
  const name = String(v.bus_terminal ?? "").trim();
  return !name ? null : /terminal|stand|station/i.test(name) ? name : `${name} Bus Terminal`;
};
const chosenTerminal = (v: Record<string, unknown>) => (v.transport_mode === "bus" ? busTerminal(v) : (v.terminal as string) || null);

const travelFields = (direction: "departure" | "arrival"): Field[] => [
  { name: "direction", label: "common.record", control: "hidden" },
  { name: "travel_date", label: "common.date", control: "date", required: true },
  // Each traveller with the email and phone the pickup details are sent to (Add traveller opens a dialog).
  {
    name: "traveller_list",
    label: "travel.travellers",
    control: "rows",
    childTable: "travel_travellers",
    fk: "movement_id",
    dialog: true,
    minRows: 1,
    addLabel: "travel.add_traveller",
    description: "travel.traveller_contact_hint",
    fields: [
      { name: "name", label: "travel.traveller_name", control: "text", required: true },
      { name: "email", label: "travel.traveller_email", control: "email" },
      { name: "phone", label: "travel.traveller_phone", control: "tel" },
    ],
    defaultRow: () => ({ name: "", email: "", phone: "" }),
  },
  { name: "transport_mode", label: "travel.mode_of_transport", control: "radio", inline: true, options: TRANSPORT_MODES, required: true },
  {
    name: "terminal",
    label: "travel.terminal",
    control: "select",
    optionsBy: (v) => terminalOptions(v.transport_mode),
    required: true,
    showWhen: { field: "transport_mode", in: ["air", "marine", "railway"] },
    // One marine terminal: chosen by itself.
    prefill: { deps: ["transport_mode"], compute: (v) => (v.transport_mode === "marine" ? terminalOptions("marine")[0]?.value : v.transport_mode === "air" || v.transport_mode === "railway" ? "" : undefined) },
  },
  { name: "bus_terminal", label: "travel.bus_terminal", control: "text", required: true, description: "travel.bus_terminal_hint", showWhen: { field: "transport_mode", equals: "bus" } },
  { name: "flight", label: "travel.reservation_no", control: "text" },
  { name: "flight_time", label: direction === "departure" ? "travel.departure_time" : "travel.arrival_time", control: "time", required: true },
  ...(direction === "departure"
    ? ([
        { name: "pickup_from", label: "travel.pickup_from", control: "text", required: true },
        {
          name: "pickup_time",
          label: "travel.pickup_time",
          control: "time",
          description: "travel.pickup_rule",
          // Air, marine and railway: 3 hours before (JNIA 3.5 hours); bus: 2.5 hours.
          prefill: { deps: ["transport_mode", "terminal", "flight_time"], compute: (v) => timeMinus(v.flight_time, pickupLeadHours(v.transport_mode, v.terminal)) },
        },
        { name: "transport_to", label: "travel.transport_to", control: "auto", format: "text", compute: (v) => chosenTerminal(v) },
      ] as Field[])
    : ([
        { name: "pickup_from", label: "travel.pickup_from", control: "auto", format: "text", compute: (v) => chosenTerminal(v) },
        { name: "transport_to", label: "travel.transport_to", control: "text" },
        { name: "host", label: "travel.host", control: "text", required: true },
      ] as Field[])),
  { name: "driver_id", label: "inspections.driver", control: "select", source: "drivers" },
  { name: "vehicle_id", label: "inspections.vehicle", control: "select", source: "vehicles", description: "travel.vehicle_optional" },
  { name: "notes", label: "common.notes", control: "textarea" },
];

const travelColumns = (direction: "departure" | "arrival"): ColumnSpec[] => [
  { key: "travel_date", header: "common.date", type: "date" },
  { key: "travellers", header: "travel.travellers", type: "items", nowrap: true },
  { key: "traveller_phone", header: "travel.phone", type: "items" },
  { key: "transport_mode", header: "travel.mode", type: "label", options: TRANSPORT_MODES },
  { key: "terminal", header: "travel.terminal" },
  { key: "flight", header: "travel.reservation_no" },
  { key: "flight_time", header: direction === "departure" ? "travel.departure_time" : "travel.arrival_time", type: "time" },
  { key: "pickup_from", header: "travel.pickup_from" },
  ...(direction === "departure" ? ([{ key: "pickup_time", header: "travel.pickup_time", type: "time" }] as ColumnSpec[]) : []),
  { key: "transport_to", header: "travel.transport_to" },
  ...(direction === "arrival" ? ([{ key: "host", header: "travel.host" }] as ColumnSpec[]) : []),
  { key: "driver.full_name", header: "inspections.driver" },
  { key: "driver.phone", header: "admin.outstation.phone" },
  { key: "vehicle.registration", header: "fleet.reg" },
  { key: "vehicle_name", header: "fleet.make_model" },
  // Sent to traveller: Sent (green) or Not sent (red).
  { key: "notified_at", header: "travel.sent_to_traveller", type: "sent" },
];

const travelModule = (direction: "departure" | "arrival"): ModuleDef => ({
  key: direction === "departure" ? "expenses.travel.departures" : "expenses.travel.arrivals",
  path: direction === "departure" ? "/travel/departures" : "/travel/arrivals",
  landOn: "month",
  resource: "expenses.travel",
  table: "travel_movements",
  title: direction === "departure" ? "travel.departures.title" : "travel.arrivals.title",
  description: direction === "departure" ? "travel.departures.description" : "travel.arrivals.description",
  newLabel: direction === "departure" ? "travel.departures.new" : "travel.arrivals.new",
  exportName: direction === "departure" ? "local-departures" : "local-arrivals",
  optionSources: ["drivers", "vehicles"],
  fixed: { direction },
  detailExtra: "travel_notify",
  titleOf: (r) => `${r.travel_date ?? ""} ${r.flight ?? ""}`.trim(),
  schema: { table: "travel_movements", resource: "expenses.travel", omitOnSave: ["notified_at", "notified_to"], sections: [{ fields: travelFields(direction) }] },
  list: {
    select: "*, driver:drivers(full_name, phone), vehicle:vehicles(make, model, registration)",
    eq: { direction },
    orderBy: { column: "travel_date", ascending: false },
    searchKeys: ["travellers", "terminal", "flight", "driver.full_name", "traveller_phone"],
    derive: (r) => {
      const v = r.vehicle as { make?: string; model?: string } | null;
      return { vehicle_name: v ? `${v.make ?? ""} ${v.model ?? ""}`.trim() : null };
    },
    columns: travelColumns(direction),
  },
});

/** One spend of a petty cash request, on a vehicle, with its receipt. Verified by the fleet manager. */
export const pettyCashTransactions: ModuleDef = {
  key: "expenses.admin.petty_cash.transactions",
  path: "/administration/petty-cash/transactions",
  landOn: "month",
  resource: "expenses.admin.petty_cash",
  table: "petty_cash_transactions",
  title: "admin.petty_cash.transactions",
  description: "admin.petty_cash.transactions_description",
  newLabel: "admin.petty_cash.add_transaction",
  exportName: "petty-cash-transactions",
  optionSources: ["petty_cash_requests", "vehicles"],
  isRequest: true,
  editableStatuses: ["draft", "rejected"],
  // Transactions are verified by the fleet manager, not approved. Once verified each is also a
  // miscellaneous expense (from petty cash).
  statusLabels: { approved: "status.verified" },
  titleOf: (r) => `${r.description ?? ""} ${r.txn_date ?? ""}`.trim(),
  schema: {
    table: "petty_cash_transactions",
    resource: "expenses.admin.petty_cash",
    isRequest: true,
    // A draft (or a rejected one) can be changed by anyone who records petty cash.
    creatorEditsDraft: "anyone",
    sections: [
      {
        fields: [
          { name: "petty_cash_request_id", label: "admin.petty_cash.request_for", control: "select", source: "petty_cash_requests", required: true, description: "admin.petty_cash.request_for_hint" },
          { name: "txn_date", label: "common.date", control: "date", required: true },
          { name: "description", label: "admin.petty_cash.description_field", control: "text", required: true },
          { name: "vehicle_id", label: "admin.petty_cash.vehicle_used", control: "select", source: "vehicles", required: true, description: "admin.petty_cash.vehicle_used_hint" },
          { name: "quantity", label: "expenses.misc.quantity", control: "number", min: 0, step: 0.01, required: true },
          { name: "unit", label: "expenses.misc.unit", control: "text" },
          { name: "price_tzs", label: "admin.petty_cash.price", control: "number", min: 0, unit: "TZS", required: true },
          { name: "amount_tzs", label: "expenses.misc.amount", control: "auto", format: "tzs", compute: (v) => (v.quantity === "" || v.price_tzs === "" ? null : Number(v.quantity) * Number(v.price_tzs)) },
          // The person who sends the request signs it (shown on Submitted in the action history).
          { name: "requester_signature", label: "common.requester_signature", control: "signature", required: true },
        ],
      },
      {
        title: "admin.petty_cash.doc.receipt",
        description: "admin.petty_cash.receipt_hint",
        fields: [{ name: "receipt", label: "admin.petty_cash.doc.receipt", control: "file", bucket: "forms", labels: ["admin.petty_cash.doc.receipt"] }],
      },
    ],
  },
  list: {
    select: "*, request:petty_cash_requests(requester_name, purpose), vehicle:vehicles(registration)",
    orderBy: { column: "txn_date", ascending: false },
    searchKeys: ["description", "request.requester_name", "vehicle.registration", "status"],
    statusColumn: "status",
    columns: [
      { key: "txn_date", header: "common.date", type: "date" },
      { key: "request.requester_name", header: "admin.petty_cash.requester" },
      { key: "description", header: "admin.petty_cash.description_field" },
      { key: "vehicle.registration", header: "inspections.vehicle" },
      { key: "quantity", header: "expenses.misc.quantity", type: "number" },
      { key: "price_tzs", header: "admin.petty_cash.price", type: "tzs" },
      { key: "amount_tzs", header: "expenses.misc.amount", type: "tzs" },
      { key: "status", header: "common.status", type: "status" },
      // Who verified it: the fleet manager (kept by the database).
      { key: "verified_by", header: "admin.petty_cash.verified_by", type: "items" },
    ],
  },
};

export const travelDepartures = travelModule("departure");
export const travelArrivals = travelModule("arrival");

/**
 * Vehicle operations: anything bought for the fleet that has no page of its own. Verified petty cash
 * transactions are here too (from petty cash, with whose petty cash it is); they are changed on the
 * transaction.
 */
export const miscExpenses: ModuleDef = {
  key: "expenses.misc",
  path: "/expenses/misc",
  landOn: "month",
  listExtra: "misc_summary",
  resource: "expenses.misc",
  table: "misc_expenses",
  title: "expenses.misc.title",
  description: "expenses.misc.description",
  newLabel: "expenses.misc.new",
  exportName: "miscellaneous-expenses",
  optionSources: ["vehicles"],
  titleOf: (r) => `${r.description ?? ""} ${r.expense_date ?? ""}`.trim(),
  lockedWhen: (r) => r.source === "petty_cash",
  detailExtra: "misc_petty_cash",
  sideExtra: "misc_vehicle",
  listDocs: false,
  schema: {
    table: "misc_expenses",
    omitOnSave: ["source", "petty_cash_transaction_id", "petty_cash_request_id", "petty_cash_owner"],
    resource: "expenses.misc",
    sections: [
      {
        fields: [
          { name: "expense_date", label: "common.date", control: "date", required: true },
          { name: "vehicle_id", label: "inspections.vehicle", control: "select", source: "vehicles" },
          { name: "description", label: "expenses.misc.description_field", control: "text", required: true, colSpan: 2 },
          { name: "quantity", label: "expenses.misc.quantity", control: "number", min: 0, step: 0.01, required: true },
          { name: "unit", label: "expenses.misc.unit", control: "text", placeholder: "expenses.misc.unit_placeholder" },
          { name: "unit_price_tzs", label: "expenses.misc.unit_price", control: "number", min: 0, unit: "TZS", required: true },
          {
            name: "amount_tzs",
            label: "expenses.misc.amount",
            control: "auto",
            format: "tzs",
            compute: (v) => (v.quantity === "" || v.quantity == null || v.unit_price_tzs === "" || v.unit_price_tzs == null ? null : Number(v.quantity) * Number(v.unit_price_tzs)),
          },
          { name: "supplier", label: "expenses.misc.supplier", control: "text" },
          { name: "notes", label: "common.notes", control: "textarea" },
          { name: "receipt", label: "expenses.misc.receipt", control: "file", bucket: "forms", labels: ["expenses.misc.receipt"] },
        ],
      },
    ],
  },
  // One row per vehicle in the chosen dates: the total and how many; the newest record opens, and its
  // History button lists the others (date, description, source, quantity, price, receipt are there).
  list: {
    select: "*, vehicle:vehicles(registration, make, model)",
    orderBy: { column: "expense_date", ascending: false },
    searchKeys: ["vehicle.registration", "make_model", "description", "supplier", "petty_cash_owner"],
    dateKey: "expense_date",
    latestPer: "vehicle_id",
    latestInRange: true,
    latestSum: ["amount_tzs"],
    // No Total row under the table (one line per vehicle).
    derive: (r) => {
      const v = r.vehicle as { make?: string | null; model?: string | null } | null;
      return { make_model: [v?.make, v?.model].filter(Boolean).join(" ") };
    },
    columns: [
      { key: "vehicle.registration", header: "fleet.reg" },
      { key: "make_model", header: "fleet.make_model" },
      { key: "records_count", header: "expenses.misc.records_count", type: "number", digits: 0 },
      { key: "amount_tzs_total", header: "expenses.misc.amount", type: "tzs" },
    ],
  },
};

/** Fleet expenses > Miscellaneous expenses records: read from Vehicle operations > Miscellaneous expenses. */
export const miscExpenseRecords: ModuleDef = {
  ...miscExpenses,
  key: "expenses.misc.records",
  path: "/expenses/misc-records",
  viewOnly: true,
  recordPath: "/expenses/misc",
  title: "expenses.misc_records.title",
  description: "expenses.misc_records.description",
  exportName: "miscellaneous-expenses-records",
};

/** Shift handover (company Shift Handover Report): who is on duty, the vehicles' movement, their condition, events and equipment. */
const YES_NO: Option[] = [
  { value: "yes", label: "common.yes" },
  { value: "no", label: "common.no" },
];
const CONDITION: Option[] = ["good", "fair", "poor", "not_checked"].map((k) => ({ value: k, label: `handover.condition.${k}` }));
const FUEL_LEVELS: Option[] = ["empty", "quarter", "half", "three_quarters", "full"].map((k) => ({ value: k, label: `handover.fuel.${k}` }));
const PHONE_TYPES: Option[] = ["mobile", "satellite", "radio", "other"].map((k) => ({ value: k, label: `handover.phone.${k}` }));
const PHONE_STATUS: Option[] = [
  { value: "working", label: "handover.phone.working" },
  { value: "not_working", label: "handover.phone.not_working" },
];
const CHECKS = ["general", "tires", "water", "oil", "lights", "brakes", "spare", "clean"] as const;
const QUESTIONS = ["accident", "incident", "defects", "complaints", "unresolved"] as const;

export const shiftHandover: ModuleDef = {
  key: "expenses.admin.shift_handover",
  path: "/administration/shift-handover",
  landOn: "month",
  resource: "expenses.admin.shift_handover",
  table: "shift_handovers",
  title: "handover.title",
  description: "handover.description",
  newLabel: "handover.new",
  exportName: "shift-handover",
  optionSources: ["vehicles", "drivers", "company_shifts"],
  titleOf: (r) => `${r.handover_date ?? ""} ${r.shift ?? ""}`.trim(),
  schema: {
    table: "shift_handovers",
    resource: "expenses.admin.shift_handover",
    sections: [
      {
        fields: [
          { name: "handover_date", label: "common.date", control: "date", required: true },
          { name: "shift", label: "handover.shift", control: "select", source: "company_shifts", required: true },
          { name: "outgoing_coordinator", label: "handover.outgoing", control: "text", required: true },
          { name: "incoming_coordinator", label: "handover.incoming", control: "text", required: true },
          { name: "handover_time", label: "handover.time", control: "time" },
          { name: "location", label: "handover.location", control: "text" },
        ],
      },
      {
        title: "handover.section.personnel",
        fields: [
          {
            name: "personnel",
            label: "handover.section.personnel",
            control: "rows",
            childTable: "shift_handover_personnel",
            fk: "handover_id",
            addLabel: "handover.add_person",
            fields: [
              { name: "driver_id", label: "handover.name", control: "select", source: "drivers" },
              { name: "person_name", label: "handover.other_name", control: "text", description: "handover.other_name_hint" },
              { name: "on_duty", label: "handover.on_duty", control: "radio", inline: true, options: YES_NO, required: true },
              { name: "vehicle_id", label: "handover.vehicle_assigned", control: "select", source: "vehicles" },
              { name: "remarks", label: "handover.remarks", control: "text" },
            ],
            defaultRow: () => ({ driver_id: "", person_name: "", on_duty: "yes", vehicle_id: "", remarks: "" }),
          },
        ],
      },
      {
        title: "handover.section.vehicles",
        description: "handover.section.vehicles_hint",
        fields: [
          {
            name: "vehicles",
            label: "handover.section.vehicles",
            control: "rows",
            childTable: "shift_handover_vehicles",
            fk: "handover_id",
            addLabel: "handover.add_vehicle",
            fields: [
              { name: "vehicle_id", label: "handover.vehicle_reg", control: "select", source: "vehicles", required: true },
              { name: "driver_id", label: "inspections.driver", control: "select", source: "drivers" },
              { name: "opening_km", label: "handover.opening_km", control: "number", min: 0, unit: "km" },
              { name: "closing_km", label: "handover.closing_km", control: "number", min: 0, unit: "km" },
              {
                name: "total_km",
                label: "handover.total_km",
                control: "auto",
                format: "km",
                compute: (v) => (v.opening_km === "" || v.opening_km == null || v.closing_km === "" || v.closing_km == null || Number(v.closing_km) < Number(v.opening_km) ? null : Number(v.closing_km) - Number(v.opening_km)),
              },
              { name: "fuel_filled", label: "handover.fuel_filled", control: "radio", inline: true, options: YES_NO },
              { name: "fuel_level", label: "handover.fuel_level", control: "select", options: FUEL_LEVELS },
              { name: "remarks", label: "handover.remarks", control: "text", description: "handover.vehicle_remarks_hint" },
            ],
            defaultRow: () => ({ vehicle_id: "", driver_id: "", opening_km: "", closing_km: "", fuel_filled: "", fuel_level: "", remarks: "" }),
          },
        ],
      },
      {
        title: "handover.section.condition",
        fields: CHECKS.flatMap((k): Field[] => [
          { name: `cond_${k}`, label: `handover.check.${k}`, control: "radio", inline: true, options: CONDITION },
          { name: `cond_${k}_remarks`, label: "handover.action_required", control: "text" },
        ]),
      },
      {
        title: "handover.section.events",
        fields: QUESTIONS.flatMap((k): Field[] => [
          { name: `q_${k}`, label: `handover.question.${k}`, control: "radio", inline: true, options: YES_NO, required: true },
          { name: `q_${k}_details`, label: "handover.details", control: "textarea", required: true, showWhen: { field: `q_${k}`, equals: "yes" } },
        ]),
      },
      {
        title: "handover.section.equipment",
        fields: [
          {
            name: "phones",
            label: "handover.section.equipment",
            control: "rows",
            childTable: "shift_handover_phones",
            fk: "handover_id",
            addLabel: "handover.add_phone",
            fields: [
              { name: "phone_type", label: "handover.phone.type", control: "select", options: PHONE_TYPES, required: true },
              { name: "phone_number", label: "handover.phone.number", control: "tel" },
              { name: "status", label: "common.status", control: "radio", inline: true, options: PHONE_STATUS },
              { name: "remarks", label: "handover.remarks", control: "text" },
            ],
            defaultRow: () => ({ phone_type: "mobile", phone_number: "", status: "working", remarks: "" }),
          },
          { name: "other_info", label: "handover.other_info", control: "textarea" },
        ],
      },
      {
        title: "handover.section.confirmation",
        fields: [
          { name: "outgoing_signature", label: "handover.outgoing_signature", control: "signature", required: true, signer: (v) => (v.outgoing_coordinator as string) || null },
          { name: "incoming_signature", label: "handover.incoming_signature", control: "signature", signer: (v) => (v.incoming_coordinator as string) || null },
          { name: "remarks", label: "handover.remarks", control: "textarea" },
        ],
      },
    ],
  },
  list: {
    select: "*",
    orderBy: { column: "handover_date", ascending: false },
    searchKeys: ["shift", "outgoing_coordinator", "incoming_coordinator", "location"],
    columns: [
      { key: "handover_date", header: "common.date", type: "date" },
      { key: "shift", header: "handover.shift" },
      { key: "handover_time", header: "handover.time", type: "time" },
      { key: "outgoing_coordinator", header: "handover.outgoing" },
      { key: "incoming_coordinator", header: "handover.incoming" },
      { key: "location", header: "handover.location" },
      { key: "q_accident", header: "handover.col.accident", type: "label", options: YES_NO },
      { key: "q_incident", header: "handover.col.incident", type: "label", options: YES_NO },
      { key: "q_unresolved", header: "handover.col.unresolved", type: "label", options: YES_NO },
      { key: "remarks", header: "handover.remarks", type: "multiline", sortable: false },
    ],
  },
};
