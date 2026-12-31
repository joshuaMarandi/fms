import Link from "next/link";
import { ClipboardCheck, Droplets, Fuel, Route } from "lucide-react";
import { PageHeader } from "@/components/shell/page-header";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { ReminderChip, StatusChip } from "@/components/patterns/status-chip";
import { requireSession } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { formatDate, formatNumber, todayISO } from "@/lib/utils";
import { TripDialogButton } from "@/components/shell/start-trip-button";
import { EndAssignmentButton } from "@/components/modules/end-assignment-button";
import { t } from "@/i18n";

/** Driver role: no charts. A Today screen with vehicle, tasks and personal reminders. */
export async function DriverToday() {
  const session = await requireSession();
  const supabase = await createClient();
  const today = todayISO();
  const driverId = session.profile.driver_id;

  const [{ data: assignment }, { data: inspection }, { data: kmLog }, { data: reminders }, { data: requests }, { data: openTrip }, { data: cars }, { data: mine }] = await Promise.all([
    driverId
      ? supabase.from("vehicle_assignments").select("vehicle_id, request:vehicle_requests(date_needed, date_to, destination)").eq("driver_id", driverId).order("assigned_at", { ascending: false }).limit(1).maybeSingle()
      : { data: null },
    driverId ? supabase.from("daily_inspections").select("id, remark, vehicle_id").eq("driver_id", driverId).eq("inspection_date", today).is("deleted_at", null).limit(1).maybeSingle() : { data: null },
    driverId ? supabase.from("km_logs").select("id, total_km, trip_count, vehicle_id").eq("driver_id", driverId).eq("log_date", today).is("deleted_at", null).limit(1).maybeSingle() : { data: null },
    supabase.from("reminders").select("title, due_date, reminder_type").is("deleted_at", null).neq("status", "done").not("driver_id", "is", null).order("due_date").limit(6),
    driverId ? supabase.from("fuel_requests").select("id, request_date, status, approved_l").eq("driver_id", driverId).is("deleted_at", null).order("request_date", { ascending: false }).limit(3) : { data: [] },
    // The trip on its way (started with Depart): finished here with Nimefika.
    driverId ? supabase.rpc("driver_open_trip") : { data: [] },
    // Vehicle details without Fleet rights.
    driverId ? supabase.rpc("driver_vehicle_choices") : { data: [] },
    // Approved vehicle requests assigned to this driver: each trip serves one.
    driverId ? supabase.rpc("driver_assignments") : { data: [] },
  ]);
  const assignments = (mine ?? []) as {
    request_id: string;
    registration: string;
    destination: string | null;
    date_needed: string | null;
    date_to: string | null;
    time_from: string | null;
    requester: string | null;
    trips: number;
    on_trip: boolean;
  }[];
  const trip = ((openTrip ?? []) as { registration: string | null; departing_location: string; departure_time: string | null; km_start: number }[])[0] ?? null;

  const a = assignment as { vehicle_id: string | null; request: { date_needed: string; date_to: string | null; destination: string } | null } | null;
  const vehicle = ((cars ?? []) as { id: string; registration: string; make: string; model: string; odometer_km: number }[]).find((v) => v.id === a?.vehicle_id) ?? null;
  const insp = inspection as { id: string; remark: string; vehicle_id: string } | null;
  const log = kmLog as { id: string; total_km: number; trip_count: number } | null;

  const tasks = [
    { done: !!insp, label: t("inspections.daily.title"), href: insp ? `/inspections/daily/${insp.id}` : "/inspections/daily/new", icon: ClipboardCheck },
    { done: !!log, label: t("daily_use.km_log.title"), href: "/daily-use/km-log", icon: Route, sub: log ? `${log.trip_count} ${t("nav.trips").toLowerCase()} · ${formatNumber(log.total_km)} km` : undefined },
    { done: false, label: t("daily_use.fuel.new"), href: "/daily-use/fuel-requests/new", icon: Fuel },
    ...(session.can("expenses.washing", "create") ? [{ done: false, label: t("expenses.washing.new"), href: "/expenses/washing/new", icon: Droplets }] : []),
  ];

  return (
    <>
      <PageHeader title={t("dashboard.today")} description={t("dashboard.today_description")} />
      {trip ? (
        <Card className="border-primary/40">
          <CardHeader className="gap-1">
            <CardTitle className="flex flex-wrap items-center gap-2 text-base">
              <span className="relative flex size-2.5">
                <span className="absolute inline-flex size-full animate-ping rounded-full bg-primary opacity-60" />
                <span className="relative inline-flex size-2.5 rounded-full bg-primary" />
              </span>
              {t("trip.in_transit")} · {trip.registration}
            </CardTitle>
            <CardDescription>
              {t("trip.from_at", { place: trip.departing_location, time: (trip.departure_time ?? "").slice(0, 5) })} · {t("daily_use.km_log.km_start")} {formatNumber(trip.km_start)}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <TripDialogButton label={t("trip.arrive")} size="lg" className="h-14 w-full text-base" />
          </CardContent>
        </Card>
      ) : null}
      {assignments.length > 0 ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t("dashboard.my_assignments")}</CardTitle>
            <CardDescription>{t("dashboard.my_assignments_hint")}</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-3">
            {assignments.map((x) => (
              <div key={x.request_id} className="flex flex-wrap items-center gap-3 rounded-lg border p-4">
                <Link href={`/daily-use/trip-requests/${x.request_id}`} className="min-w-0 flex-1 hover:underline">
                  <span className="block text-base font-semibold">{x.destination || "—"}</span>
                  <span className="block text-sm text-muted-foreground">
                    {[x.date_needed ? formatDate(x.date_needed) : null, x.date_to && x.date_to !== x.date_needed ? `${t("common.to").toLowerCase()} ${formatDate(x.date_to)}` : null, x.time_from ? x.time_from.slice(0, 5) : null].filter(Boolean).join(" ")}
                  </span>
                  <span className="block text-xs text-muted-foreground">
                    {t("trip.assignment_trips", { vehicle: x.registration, count: String(x.trips) })}
                    {x.requester ? ` · ${x.requester}` : ""}
                  </span>
                </Link>
                {x.on_trip ? (
                  <span className="text-sm font-medium text-primary">{t("dashboard.on_trip_now")}</span>
                ) : trip ? null : (
                  <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
                    <TripDialogButton label={x.trips > 0 ? t("trip.add_another") : t("trip.start_button")} size="lg" className="h-12 w-full sm:w-auto" requestId={x.request_id} />
                    {/* After the last trip: the vehicle is returned and the request becomes Completed. */}
                    {x.trips > 0 ? <EndAssignmentButton requestId={x.request_id} trips={x.trips} className="w-full sm:w-auto" /> : null}
                  </div>
                )}
              </div>
            ))}
          </CardContent>
        </Card>
      ) : null}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t("dashboard.my_vehicle")}</CardTitle>
          {vehicle ? <CardDescription>{a?.request ? `${a.request.destination} · ${formatDate(a.request.date_needed)}` : ""}</CardDescription> : null}
        </CardHeader>
        <CardContent>
          {vehicle ? (
            <Link href={`/fleet/${vehicle.id}`} className="flex items-center justify-between rounded-lg border p-4 hover:bg-muted/40">
              <span>
                <span className="block text-lg font-semibold">{vehicle.registration}</span>
                <span className="block text-sm text-muted-foreground">
                  {vehicle.make} {vehicle.model}
                </span>
              </span>
              <span className="text-right text-sm tabular-nums">{formatNumber(vehicle.odometer_km)} km</span>
            </Link>
          ) : (
            <p className="text-sm text-muted-foreground">{t("dashboard.no_vehicle")}</p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t("dashboard.tasks")}</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-2">
          {tasks.map((task) => {
            const Icon = task.icon;
            return (
              <Button key={task.label} asChild variant="outline" size="lg" className="h-auto justify-start py-4">
                <Link href={task.href}>
                  <span className="flex size-10 items-center justify-center rounded-lg bg-primary/10 text-primary">
                    <Icon className="size-5" aria-hidden="true" />
                  </span>
                  <span className="ml-2 flex-1 text-left">
                    <span className="block font-medium">{task.label}</span>
                    <span className="block text-xs text-muted-foreground">{task.sub ?? (task.done ? t("status.done") : t("status.not_started"))}</span>
                  </span>
                  <StatusChip status={task.done ? "done" : "not_started"} />
                </Link>
              </Button>
            );
          })}
        </CardContent>
      </Card>

      <div className="grid gap-6 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t("dashboard.my_reminders")}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            {((reminders ?? []) as { title: string; due_date: string | null }[]).map((r, i) => (
              <div key={i} className="flex items-center justify-between gap-2 rounded-lg border p-2">
                <span className="truncate">{r.title}</span>
                <ReminderChip date={r.due_date} />
              </div>
            ))}
            {(reminders ?? []).length === 0 ? <p className="text-muted-foreground">{t("dashboard.lists.nothing_pending")}</p> : null}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t("daily_use.fuel.title")}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            {((requests ?? []) as { id: string; request_date: string; status: string; approved_l: number | null }[]).map((r) => (
              <Link key={r.id} href={`/daily-use/fuel-requests/${r.id}`} className="flex items-center justify-between gap-2 rounded-lg border p-2 hover:bg-muted/40">
                <span>
                  {formatDate(r.request_date)}
                  {r.approved_l ? <span className="ml-2 text-muted-foreground">{formatNumber(r.approved_l, 1)} L</span> : null}
                </span>
                <StatusChip status={r.status} />
              </Link>
            ))}
            {(requests ?? []).length === 0 ? <p className="text-muted-foreground">{t("common.empty_title")}</p> : null}
          </CardContent>
        </Card>
      </div>
    </>
  );
}
