import type { ModuleDef } from "./types";
import type { Field } from "@/lib/forms/schema";
import { t } from "@/i18n";

const num = (v: unknown) => (v === "" || v === null || v === undefined ? NaN : Number(v));

type Ctx = { options: { vehicles?: Record<string, unknown>[] } };
const vehicleOf = (values: Record<string, unknown>, ctx: Ctx) => (ctx.options.vehicles ?? []).find((v) => v.value === values.vehicle_id);
/** Km at the end of the vehicle's last logged trip (or its odometer when it has none). */
const lastKmEnd = (values: Record<string, unknown>, ctx: Ctx) => {
  const v = vehicleOf(values, ctx);
  return v ? ((v.last_km_end ?? v.odometer_km ?? "") as number | string) : "";
};
/** Where the vehicle's last logged trip ended. */
const lastDestination = (values: Record<string, unknown>, ctx: Ctx) => {
  const v = vehicleOf(values, ctx);
  return v ? ((v.last_km_destination ?? "") as string) : "";
};
const filled = (v: unknown) => v !== null && v !== undefined && v !== "";
/** Current odometer reading at the vehicle's last refuel (or its odometer when it has none). */
const lastFuelOdometer = (values: Record<string, unknown>, ctx: Ctx) => {
  const v = vehicleOf(values, ctx);
  return v ? ((v.last_fuel_odometer ?? v.odometer_km ?? "") as number | string) : "";
};
/** Litres put in at the vehicle's last refuel. */
const lastFuelFilled = (values: Record<string, unknown>, ctx: Ctx) => {
  const v = vehicleOf(values, ctx);
  return v ? ((v.last_fuel_filled ?? "") as number | string) : "";
};
/** Km run since the last refuel: current minus previous reading. */
const fuelKmRun = (values: Record<string, unknown>, ctx: Ctx) => {
  const prev = num(values.previous_odometer === "" || values.previous_odometer == null ? lastFuelOdometer(values, ctx) : values.previous_odometer);
  const run = num(values.current_odometer) - prev;
  return Number.isNaN(run) || run < 0 ? null : run;
};
/** Fuel required: km run divided by the vehicle's consumption rate (km per litre). */
const fuelRequired = (values: Record<string, unknown>, ctx: Ctx) => {
  const run = fuelKmRun(values, ctx);
  const rate = num(vehicleOf(values, ctx)?.target_km_per_l);
  if (run === null || Number.isNaN(rate) || rate <= 0) return undefined;
  // Never more than the tank holds: balance in the tank + fuel requested = tank capacity.
  const tank = num(vehicleOf(values, ctx)?.fuel_tank_capacity_l);
  const need = Math.round((run / rate) * 10) / 10;
  return !Number.isNaN(tank) && tank > 0 ? Math.min(need, tank) : need;
};

export const kmLogs: ModuleDef = {
  key: "daily_use.km_log",
  path: "/daily-use/km-log",
  resource: "daily_use.km_log",
  table: "km_logs",
  title: "daily_use.km_log.title",
  description: "daily_use.km_log.description",
  newLabel: "daily_use.km_log.new",
  exportName: "km-logs",
  optionSources: ["vehicles", "drivers"],
  titleOf: (r) => `${(r.vehicle as { registration?: string } | undefined)?.registration ?? ""} ${r.log_date ?? ""}`.trim(),
  schema: {
    table: "km_logs",
    resource: "daily_use.km_log",
    sections: [
      {
        fields: [
          { name: "vehicle_id", label: "inspections.vehicle", control: "select", source: "vehicles", required: true },
          { name: "driver_id", label: "inspections.driver_name", control: "select", source: "drivers", description: "Auto: the current driver when left empty", selfForDriver: true },
          { name: "log_date", label: "common.date", control: "date", required: true },
          {
            name: "trips",
            label: "daily_use.km_log.trips",
            control: "rows",
            childTable: "km_log_trips",
            fk: "km_log_id",
            minRows: 1,
            addLabel: "daily_use.km_log.add_trip",
            fields: [
              {
                name: "departing_location",
                label: "daily_use.km_log.departing",
                control: "text",
                required: true,
                description: "daily_use.km_log.departing_hint",
                prefill: { deps: ["vehicle_id"], compute: (values, ctx, i) => (i === 0 ? lastDestination(values, ctx) : undefined) },
                chainFrom: "destination",
                // Taken from the last trip: locked. The vehicle's very first trip is typed in.
                lockWhen: (values, ctx, i) => (i ?? 0) > 0 || filled(lastDestination(values, ctx)),
              },
              { name: "departure_time", label: "daily_use.km_log.departure_time", control: "time" },
              {
                name: "km_start",
                label: "daily_use.km_log.km_start",
                control: "number",
                min: 0,
                unit: "km",
                required: true,
                description: "daily_use.km_log.km_start_hint",
                prefill: { deps: ["vehicle_id"], compute: (values, ctx, i) => (i === 0 ? lastKmEnd(values, ctx) : undefined) },
                chainFrom: "km_end",
                lockWhen: (values, ctx, i) => (i ?? 0) > 0 || filled(lastKmEnd(values, ctx)),
              },
              { name: "km_end", label: "daily_use.km_log.km_end", control: "number", min: 0, unit: "km", required: true },
              { name: "destination", label: "daily_use.km_log.destination", control: "text", required: true },
              { name: "arrival_time", label: "daily_use.km_log.arrival_time", control: "time" },
              { name: "trip_km", label: "daily_use.km_log.trip_km", control: "auto", format: "km", compute: (row) => (Number.isNaN(num(row.km_end) - num(row.km_start)) ? null : num(row.km_end) - num(row.km_start)) },
            ],
            defaultRow: (values, rows, ctx) => {
              const last = rows[rows.length - 1];
              return { departing_location: (last?.destination as string) ?? "", departure_time: "", km_start: last ? last.km_end : lastKmEnd(values, ctx), km_end: "", destination: "", arrival_time: "" };
            },
            totals: [
              { label: "daily_use.km_log.total_km", format: "number", compute: (rows) => rows.reduce((s, r) => s + (Number.isNaN(num(r.km_end) - num(r.km_start)) ? 0 : num(r.km_end) - num(r.km_start)), 0) },
              { label: "daily_use.km_log.trip_count", format: "number", compute: (rows) => rows.length },
            ],
          },
          { name: "passenger_signature", label: "daily_use.km_log.passenger_signature", control: "signature" },
        ],
      },
    ],
  },
  list: {
    select: "*, vehicle:vehicles(registration, schedules:service_schedules(next_service_km, created_at, deleted_at)), driver:drivers(full_name), trips:km_log_trips(km_start, km_end, deleted_at)",
    orderBy: { column: "log_date", ascending: false },
    searchKeys: ["vehicle.registration", "driver.full_name"],
    derive: (row) => {
      const trips = ((row.trips as { km_start: number | null; km_end: number | null; deleted_at: string | null }[] | null) ?? []).filter((x) => !x.deleted_at);
      const starts = trips.map((x) => x.km_start).filter((v): v is number => v !== null).map(Number);
      const ends = trips.map((x) => x.km_end).filter((v): v is number => v !== null).map(Number);
      // Next km service: the vehicle's current (newest) service schedule.
      const schedules = (((row.vehicle as { schedules?: { next_service_km: number | null; created_at: string; deleted_at: string | null }[] } | null)?.schedules) ?? []).filter((s) => !s.deleted_at);
      const current = schedules.sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
      return { km_start: starts.length ? Math.min(...starts) : null, km_end: ends.length ? Math.max(...ends) : null, next_service_km: current?.next_service_km ?? null };
    },
    columns: [
      { key: "log_date", header: "common.date", type: "date" },
      { key: "vehicle.registration", header: "inspections.vehicle" },
      { key: "driver.full_name", header: "inspections.driver" },
      { key: "trip_count", header: "daily_use.km_log.col.trips", type: "number", digits: 0 },
      { key: "km_start", header: "daily_use.km_log.km_start", type: "km" },
      { key: "km_end", header: "daily_use.km_log.km_end", type: "km" },
      { key: "total_km", header: "daily_use.km_log.col.km_run", type: "km" },
      { key: "next_service_km", header: "fleet.next_service_km", type: "km" },
    ],
  },
};

const fuelDriverFields: Field[] = [
  { name: "driver_id", label: "inspections.driver_name", control: "select", source: "drivers", description: "Auto: the current driver when left empty", selfForDriver: true },
  { name: "vehicle_id", label: "inspections.vehicle", control: "select", source: "vehicles", required: true },
  {
    name: "tank_capacity",
    label: "daily_use.fuel.tank_capacity",
    control: "auto",
    format: "litres",
    compute: (values, ctx) => (ctx.options.vehicles ?? []).find((v) => v.value === values.vehicle_id)?.fuel_tank_capacity_l ?? null,
  },
  { name: "request_date", label: "daily_use.fuel.request_date", control: "date", required: true },
  { name: "previous_odometer", label: "daily_use.fuel.previous_odometer", control: "number", min: 0, unit: "km", readOnly: true, description: "daily_use.fuel.previous_odometer_hint", prefill: { deps: ["vehicle_id"], compute: lastFuelOdometer } },
  { name: "current_odometer", label: "daily_use.fuel.current_odometer", control: "number", min: 0, unit: "km", required: true },
  { name: "km_run", label: "daily_use.fuel.km_run_since", control: "auto", format: "km", digits: 0, compute: (values, ctx) => fuelKmRun(values, ctx) },
  { name: "fuel_required_l", label: "daily_use.fuel.fuel_required", control: "number", min: 0, step: 0.1, unit: "L", required: true, description: "daily_use.fuel.fuel_required_hint", prefill: { deps: ["vehicle_id", "current_odometer"], compute: fuelRequired } },
  { name: "fuel_filled_l", label: "daily_use.fuel.fuel_filled", control: "number", min: 0, unit: "L", readOnly: true, description: "daily_use.fuel.fuel_filled_hint", prefill: { deps: ["vehicle_id"], compute: lastFuelFilled } },
  { name: "confirmation", label: "daily_use.fuel.confirmation", control: "signature", required: true },
];

export const fuelLog: ModuleDef = {
  key: "daily_use.fuel_log",
  path: "/daily-use/fuel-requests",
  resource: "daily_use.fuel_log",
  table: "fuel_requests",
  title: "daily_use.fuel.title",
  description: "daily_use.fuel.description",
  newLabel: "daily_use.fuel.new",
  exportName: "fuel-requests",
  optionSources: ["vehicles", "drivers"],
  isRequest: true,
  editableStatuses: ["draft", "rejected"],
  detailExtra: "fuel_issue",
  titleOf: (r) => `${(r.vehicle as { registration?: string } | undefined)?.registration ?? ""} ${r.request_date ?? ""}`.trim(),
  approvalExtra: (_o, record) => [{ name: "approved_l", label: "approval.approved_litres", control: "number", required: true, defaultValue: (record.fuel_required_l as number) ?? "" }],
  schema: {
    table: "fuel_requests",
    resource: "daily_use.fuel_log",
    isRequest: true,
    sections: [{ title: "daily_use.fuel.driver_request", fields: fuelDriverFields }],
  },
  list: {
    select: "*, vehicle:vehicles(registration, fuel_tank_capacity_l), driver:drivers(full_name)",
    orderBy: { column: "request_date", ascending: false },
    searchKeys: ["vehicle.registration", "driver.full_name", "status"],
    statusColumn: "status",
    keepVehicleColumn: true,
    columns: [
      { key: "driver.full_name", header: "inspections.driver" },
      { key: "vehicle.registration", header: "fleet.reg" },
      { key: "vehicle.fuel_tank_capacity_l", header: "daily_use.fuel.col.tank", type: "litres", digits: 0 },
      { key: "request_date", header: "daily_use.fuel.col.request_date", type: "date" },
      { key: "previous_odometer", header: "daily_use.fuel.col.previous", type: "km" },
      { key: "current_odometer", header: "daily_use.fuel.col.current", type: "km" },
      { key: "km_run", header: "daily_use.fuel.col.km_run", type: "km" },
      { key: "fuel_required_l", header: "daily_use.fuel.col.required", type: "litres" },
      { key: "fuel_filled_l", header: "daily_use.fuel.col.filled", type: "litres" },
      { key: "status", header: "common.status", type: "status" },
    ],
  },
};

export const tripRequests: ModuleDef = {
  key: "daily_use.trip_requests",
  path: "/daily-use/trip-requests",
  // Opens on today; the dates in the top bar (or View all) show other days.
  landOn: "day",
  resource: "daily_use.trip_requests",
  table: "vehicle_requests",
  title: "daily_use.trips.title",
  description: "daily_use.trips.description",
  newLabel: "daily_use.trips.new",
  exportName: "vehicle-requests",
  optionSources: ["vehicles", "drivers"],
  isRequest: true,
  editableStatuses: ["draft", "rejected"],
  // Inside a request: the assignment, then every request of the same person (newest first).
  detailExtra: "trip_assignment,trip_runs,requester_requests",
  listExtra: "trip_summary",
  titleOf: (r) => `${r.requester_name ?? ""}: ${r.destination ?? ""}`,
  approvalExtra: (options) => [
    { name: "driver_id", label: "approval.assigned_driver", control: "select", required: true, options: (options.drivers ?? []).map((d) => ({ value: d.value, label: `${d.label}${d.phone ? ` (${d.phone})` : ""}` })) },
    { name: "vehicle_id", label: "approval.assigned_vehicle", control: "select", required: true, options: (options.vehicles ?? []).filter((v) => v.status !== "out_of_service").map((v) => ({ value: v.value, label: v.label })) },
  ],
  schema: {
    table: "vehicle_requests",
    resource: "daily_use.trip_requests",
    isRequest: true,
    sections: [
      {
        fields: [
          {
            name: "trip_type",
            label: "daily_use.trips.type",
            control: "radio",
            required: true,
            inline: true,
            options: [
              { value: "short", label: "daily_use.trips.type.short" },
              { value: "long", label: "daily_use.trips.type.long" },
            ],
          },
          { name: "requester_name", label: "daily_use.trips.requester", control: "auto", compute: (v, ctx) => (v.requester_name as string) || ctx.session.fullName },
          { name: "requester_phone", label: "daily_use.trips.requester_phone", control: "tel", description: "Auto: your profile phone when left empty" },
          { name: "requested_at", label: "daily_use.trips.requested_at", control: "auto", format: "date", compute: (v) => (v.requested_at as string) ?? new Date().toISOString() },
          // A long trip has its dates only: no times and no duration.
          { name: "date_needed", label: "daily_use.trips.date_needed", control: "date", required: true, description: "For a long trip this is the date from" },
          { name: "date_to", label: "daily_use.trips.date_to", control: "date", required: true, showWhen: { field: "trip_type", equals: "long" } },
          { name: "time_from", label: "daily_use.trips.time_from", control: "time", required: true, showWhen: { field: "trip_type", not: "long" } },
          { name: "time_to", label: "daily_use.trips.time_to", control: "time", required: true, showWhen: { field: "trip_type", not: "long" } },
          {
            name: "purpose_type",
            label: "daily_use.trips.purpose_type",
            control: "radio",
            required: true,
            inline: true,
            options: [
              { value: "official", label: "daily_use.trips.purpose.official" },
              { value: "personal", label: "daily_use.trips.purpose.personal" },
            ],
          },
          { name: "purpose", label: "daily_use.trips.purpose", control: "textarea", required: true },
          { name: "departure_time", label: "daily_use.trips.departure_time", control: "time", required: true },
          { name: "duration_hours", label: "daily_use.trips.duration", control: "number", min: 0, step: 0.5, unit: "h", required: true, showWhen: { field: "trip_type", not: "long" } },
          { name: "occupants", label: "daily_use.trips.occupants", control: "number", min: 1, integer: true, required: true },
          { name: "destination", label: "daily_use.trips.destination", control: "text", required: true },
          { name: "confirmation", label: "daily_use.trips.confirmation", control: "signature", required: true },
        ],
      },
    ],
  },
  list: {
    select: "*, assignment:vehicle_assignments(driver:drivers(full_name), vehicle:vehicles(registration))",
    orderBy: { column: "requested_at", ascending: false },
    searchKeys: ["requester_name", "destination", "status", "trip_type"],
    statusColumn: "status",
    // Trip: the kind of trip and where to, in one column.
    derive: (r) => ({ trip: [r.trip_type ? t(`daily_use.trips.type.${r.trip_type}`) : "", r.destination ?? ""].filter(Boolean).join(": ") }),
    // One row per person: their latest request still waiting (or their latest one); the others,
    // approved included, are inside the request.
    latestPer: "requester_name",
    latestInRange: true,
    latestPrefer: { column: "status", values: ["submitted", "draft"] },
    columns: [
      { key: "requester_name", header: "daily_use.trips.requester" },
      { key: "requested_at", header: "daily_use.trips.col.time_date", type: "datetime" },
      { key: "trip", header: "daily_use.trips.col.trip" },
      { key: "date_needed", header: "daily_use.trips.date_needed", type: "date" },
      { key: "occupants", header: "daily_use.trips.occupants", type: "number", digits: 0 },
      { key: "status", header: "common.status", type: "status" },
      { key: "records_count", header: "trips.requests_count", type: "number", digits: 0 },
    ],
  },
};

/** Fuel log: the fuel actually issued to each vehicle (from approved fuel requests). */
export const fuelIssues: ModuleDef = {
  key: "daily_use.fuel_issues",
  path: "/daily-use/fuel-log",
  resource: "daily_use.fuel_log",
  table: "fuel_issues",
  title: "daily_use.fuel_issues.title",
  description: "daily_use.fuel_issues.description",
  newLabel: "daily_use.fuel.new",
  exportName: "fuel-log",
  optionSources: ["vehicles", "drivers"],
  titleOf: (r) => `${(r.vehicle as { registration?: string } | undefined)?.registration ?? ""} ${r.issue_date ?? ""}`.trim(),
  schema: {
    table: "fuel_issues",
    resource: "daily_use.fuel_log",
    sections: [
      {
        fields: [
          { name: "vehicle_id", label: "inspections.vehicle", control: "select", source: "vehicles", required: true },
          { name: "driver_id", label: "inspections.driver", control: "select", source: "drivers" },
          { name: "issue_date", label: "daily_use.fuel_issues.date", control: "date", required: true },
          { name: "previous_odometer", label: "daily_use.fuel.col.previous", control: "number", min: 0, unit: "km" },
          { name: "current_odometer", label: "daily_use.fuel.col.current", control: "number", min: 0, unit: "km" },
          { name: "fuel_issued_l", label: "daily_use.fuel_issues.issued", control: "number", min: 0, step: 0.1, unit: "L", required: true },
          { name: "price_per_litre", label: "daily_use.fuel_issues.price", control: "number", min: 0, unit: "TZS" },
          { name: "total_cost_tzs", label: "daily_use.fuel_issues.total_cost", control: "auto", format: "tzs", compute: (v) => (v.fuel_issued_l === "" || v.fuel_issued_l == null || v.price_per_litre === "" || v.price_per_litre == null ? null : Math.round(Number(v.fuel_issued_l) * Number(v.price_per_litre) * 100) / 100) },
        ],
      },
    ],
  },
  list: {
    select: "*, vehicle:vehicles(registration), driver:drivers(full_name)",
    // Km run since the last refill were covered by that refill: ratio = km run / fuel consumed.
    derive: (r) => {
      const used = r.previous_filled_l == null ? null : Number(r.previous_filled_l);
      const km = r.km_run == null ? null : Number(r.km_run);
      return { ratio: used && km != null ? Math.round((km / used) * 100) / 100 : null };
    },
    orderBy: { column: "issue_date", ascending: false },
    searchKeys: ["vehicle.registration", "driver.full_name"],
    columns: [
      { key: "issue_date", header: "daily_use.fuel_issues.date", type: "date" },
      { key: "vehicle.registration", header: "fleet.reg" },
      { key: "fuel_issued_l", header: "daily_use.fuel_issues.filled", type: "litres" },
      { key: "balance_l", header: "hub.col.fuel_balance", type: "litres" },
      { key: "previous_odometer", header: "daily_use.fuel_issues.km_start", type: "km" },
      { key: "current_odometer", header: "daily_use.fuel_issues.km_end", type: "km" },
      { key: "km_run", header: "daily_use.fuel.col.km_run", type: "km" },
      { key: "previous_filled_l", header: "daily_use.fuel_issues.consumed", type: "litres" },
      { key: "ratio", header: "daily_use.fuel_issues.consumption", type: "number", digits: 2 },
      { key: "price_per_litre", header: "daily_use.fuel_issues.price", type: "tzs" },
      { key: "total_cost_tzs", header: "daily_use.fuel_issues.total_cost", type: "tzs" },
    ],
  },
};
