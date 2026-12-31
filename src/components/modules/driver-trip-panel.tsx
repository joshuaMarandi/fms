"use client";

import * as React from "react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { Flag, Navigation, Timer, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { ConfirmDialog } from "@/components/patterns/confirm-dialog";
import { locationReady, type PickedLocation } from "@/lib/location";
import { createClient } from "@/lib/supabase/client";
import { callRpc } from "@/lib/data/records";
import { cn, formatDate, formatNumber, todayISO } from "@/lib/utils";
import { t } from "@/i18n";

// The map runs in the browser only.
const LocationPicker = dynamic(
  () =>
    import("@/components/modules/location-picker").then(
      (m) => m.LocationPicker,
    ),
  {
    ssr: false,
    loading: () => (
      <div className="h-48 animate-pulse rounded-lg bg-muted sm:h-56" />
    ),
  },
);

type Vehicle = {
  id: string;
  registration: string;
  odometer_km: number | null;
  status: string | null;
};
/** An approved vehicle request with this driver: every trip serves one. */
type Assignment = {
  request_id: string;
  vehicle_id: string;
  registration: string;
  destination: string | null;
  date_needed: string | null;
  date_to: string | null;
  time_from: string | null;
  requester: string | null;
  trip_type: string | null;
  trips: number;
  on_trip: boolean;
};
const assignmentLabel = (a: Assignment) =>
  [a.destination, a.date_needed ? formatDate(a.date_needed) : null, a.registration, a.requester].filter(Boolean).join(" · ");
/** One assignment as a tappable card: where to, when, vehicle, who asked. */
function AssignmentCard({ a, selected, onSelect }: { a: Assignment; selected: boolean; onSelect: () => void }) {
  const when = [
    a.date_needed ? formatDate(a.date_needed) : null,
    a.date_to && a.date_to !== a.date_needed ? `${t("common.to").toLowerCase()} ${formatDate(a.date_to)}` : null,
    a.time_from ? a.time_from.slice(0, 5) : null,
  ].filter(Boolean).join(" ");
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      onClick={onSelect}
      className={cn(
        "flex w-full items-start gap-3 rounded-lg border p-3 text-left transition-colors",
        selected ? "border-primary bg-primary/5 ring-1 ring-primary" : "hover:bg-muted/50",
      )}
    >
      <span className={cn("mt-1 flex size-4 shrink-0 items-center justify-center rounded-full border", selected ? "border-primary" : "border-muted-foreground/40")} aria-hidden="true">
        {selected ? <span className="size-2 rounded-full bg-primary" /> : null}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block font-semibold">{a.destination || "—"}</span>
        {when ? <span className="block text-sm text-muted-foreground">{when}</span> : null}
        <span className="block text-xs text-muted-foreground">
          {t("trip.assignment_trips", { vehicle: a.registration, count: String(a.trips) })}
          {a.requester ? ` · ${a.requester}` : ""}
        </span>
      </span>
    </button>
  );
}

type OpenTrip = {
  id: string;
  vehicle_id: string;
  registration: string | null;
  departing_location: string;
  departure_time: string | null;
  departed_at: string | null;
  km_start: number;
};

const EMPTY: PickedLocation = {
  name: "",
  lat: null,
  lng: null,
  accuracy: null,
  source: "typed",
};
const REVALIDATE = ["/daily-use/km-log"];
/** One trip longer than this is probably a typo in the km end: the driver is asked to check it. */
const LONG_TRIP_KM = 1000;
const clock = (d: Date) =>
  d.toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Africa/Dar_es_Salaam",
  });

/**
 * The driver's trip, in two taps: Depart (Naondoka) takes where they are, the time and the vehicle's last
 * km; Arrive (Nimefika) needs only the km end, and takes the time and where they arrived.
 */
/** Card shown in the header's Start trip dialog: flat (no card frame). onDone after Depart or Arrive. */
const FLAT =
  "gap-4 border-0 bg-transparent py-0 shadow-none [&>[data-slot=card-content]]:px-0 [&>[data-slot=card-header]]:px-0";

export function DriverTripPanel({
  inDialog = false,
  onDone,
  initialRequest,
}: {
  inDialog?: boolean;
  onDone?: () => void;
  /** Opened from one assignment (the dashboard's Start trip): that one is chosen and shown alone. */
  initialRequest?: string;
}) {
  const router = useRouter();
  const [loaded, setLoaded] = React.useState(false);
  const [trip, setTrip] = React.useState<OpenTrip | null>(null);
  const [vehicles, setVehicles] = React.useState<Vehicle[]>([]);
  const [lastKm, setLastKm] = React.useState<Record<string, number>>({});
  const [assignments, setAssignments] = React.useState<Assignment[]>([]);
  const [requestId, setRequestId] = React.useState(initialRequest ?? "");
  const [showAll, setShowAll] = React.useState(!initialRequest);
  const [where, setWhere] = React.useState<PickedLocation>(EMPTY);
  const [kmEnd, setKmEnd] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [now, setNow] = React.useState(() => new Date());

  const load = React.useCallback(async () => {
    const supabase = createClient();
    const [{ data: open }, { data: cars }, { data: mine }] =
      await Promise.all([
        supabase.rpc("driver_open_trip"),
        // The company's vehicles with each one's last km end (from every driver's trips).
        supabase.rpc("driver_vehicle_choices"),
        // The approved vehicle requests with this driver: a trip is for one of them.
        supabase.rpc("driver_assignments"),
      ]);
    const all = (cars ?? []) as (Vehicle & { last_km_end: number | null })[];
    const list = all.filter(
      (v) => v.status !== "out_of_service" && v.status !== "disposed",
    );
    setVehicles(list);
    setLastKm(
      Object.fromEntries(
        all
          .filter((v) => v.last_km_end !== null)
          .map((v) => [v.id, Number(v.last_km_end)]),
      ),
    );
    setTrip(((open ?? []) as OpenTrip[])[0] ?? null);
    const own = (mine ?? []) as Assignment[];
    setAssignments(own);
    // Chosen first: the one on a trip, then today's, then the next one.
    const today = todayISO();
    setRequestId((cur) =>
      own.some((a) => a.request_id === cur)
        ? cur
        : (own.find((a) => a.on_trip) ??
            own.find((a) => (a.date_needed ?? "") <= today && (a.date_to ?? a.date_needed ?? "") >= today) ??
            own[0])?.request_id ?? "",
    );
    setLoaded(true);
  }, []);

  React.useEffect(() => {
    const first = window.setTimeout(() => void load(), 0);
    const tick = window.setInterval(() => setNow(new Date()), 30000);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(tick);
    };
  }, [load]);

  const assignment = assignments.find((a) => a.request_id === requestId);
  const vehicleId = assignment?.vehicle_id ?? "";
  const vehicle = vehicles.find((v) => v.id === vehicleId);
  const kmStart = vehicle ? (lastKm[vehicle.id] ?? vehicle.odometer_km) : null;

  async function depart() {
    if (!assignment) {
      toast.error(t("trip.choose_assignment"));
      return;
    }
    if (!locationReady(where)) {
      toast.error(t("trip.need_position"));
      return;
    }
    if (!where.name.trim()) {
      toast.error(t("trip.need_from"));
      return;
    }
    setBusy(true);
    const res = await callRpc<string>(
      "driver_trip_depart",
      {
        p_vehicle: vehicleId,
        p_location: where.name.trim(),
        p_lat: where.lat,
        p_lng: where.lng,
        p_accuracy: where.accuracy,
        p_source: where.source,
        p_request: assignment.request_id,
      },
      REVALIDATE,
    );
    setBusy(false);
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    toast.success(t("trip.departed"));
    setWhere(EMPTY);
    await load();
    router.refresh();
    onDone?.();
  }

  async function arrive() {
    if (!trip) return;
    const end = Number(kmEnd);
    if (kmEnd.trim() === "" || Number.isNaN(end)) {
      toast.error(t("trip.need_km_end"));
      return;
    }
    if (end < Number(trip.km_start)) {
      toast.error(t("trip.km_end_low", { km: formatNumber(trip.km_start, 0) }));
      return;
    }
    if (!locationReady(where)) {
      toast.error(t("trip.need_position"));
      return;
    }
    if (!where.name.trim()) {
      toast.error(t("trip.need_to"));
      return;
    }
    setBusy(true);
    const res = await callRpc<string>(
      "driver_trip_arrive",
      {
        p_trip: trip.id,
        p_km_end: end,
        p_destination: where.name.trim(),
        p_lat: where.lat,
        p_lng: where.lng,
        p_accuracy: where.accuracy,
        p_source: where.source,
      },
      REVALIDATE,
    );
    setBusy(false);
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    toast.success(
      t("trip.arrived", { km: formatNumber(end - Number(trip.km_start), 0) }),
    );
    setKmEnd("");
    setWhere(EMPTY);
    await load();
    router.refresh();
    onDone?.();
  }

  async function endAssignment() {
    if (!assignment || busy) return;
    setBusy(true);
    const res = await callRpc<{ trips: number; km: number }>(
      "driver_end_assignment",
      { p_request: assignment.request_id },
      [...REVALIDATE, "/daily-use/trip-requests"],
    );
    setBusy(false);
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    toast.success(t("trip.ended", { trips: String(res.data?.trips ?? 0), km: formatNumber(Number(res.data?.km ?? 0), 0) }));
    setRequestId("");
    await load();
    router.refresh();
    onDone?.();
  }

  async function cancel() {
    if (!trip || busy) return;
    setBusy(true);
    const res = await callRpc(
      "driver_trip_cancel",
      { p_trip: trip.id },
      REVALIDATE,
    );
    setBusy(false);
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    toast.success(t("trip.cancelled"));
    setWhere(EMPTY);
    await load();
    router.refresh();
  }

  if (!loaded)
    return <div className="h-40 animate-pulse rounded-xl border bg-muted/40" />;

  if (trip) {
    const run =
      kmEnd.trim() !== "" && !Number.isNaN(Number(kmEnd))
        ? Number(kmEnd) - Number(trip.km_start)
        : null;
    const minutes = trip.departed_at
      ? Math.max(
          0,
          Math.round(
            (now.getTime() - new Date(trip.departed_at).getTime()) / 60000,
          ),
        )
      : null;
    return (
      <Card className={cn(inDialog ? FLAT : "border-primary/40")}>
        <CardHeader className="gap-1">
          <CardTitle className="flex flex-wrap items-center gap-2 text-base">
            <span className="relative flex size-2.5">
              <span className="absolute inline-flex size-full animate-ping rounded-full bg-primary opacity-60" />
              <span className="relative inline-flex size-2.5 rounded-full bg-primary" />
            </span>
            {t("trip.in_transit")} · {trip.registration}
          </CardTitle>
          <CardDescription>
            {(() => {
              const a = assignments.find((x) => x.on_trip);
              return a ? <span className="block">{t("trip.for_request", { request: assignmentLabel(a) })}</span> : null;
            })()}
            {t("trip.from_at", {
              place: trip.departing_location,
              time: (trip.departure_time ?? "").slice(0, 5),
            })}
            {minutes !== null
              ? ` · ${t("trip.on_the_way_for", { time: minutes >= 60 ? `${Math.floor(minutes / 60)} h ${minutes % 60} min` : `${minutes} min` })}`
              : ""}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-2 gap-3 text-sm">
            <div className="rounded-lg bg-muted/60 p-3">
              <span className="block text-xs text-muted-foreground">
                {t("daily_use.km_log.km_start")}
              </span>
              <span className="text-lg font-semibold tabular-nums">
                {formatNumber(trip.km_start, 0)}
              </span>
            </div>
            <div className="rounded-lg bg-muted/60 p-3">
              <span className="block text-xs text-muted-foreground">
                {t("trip.km_run")}
              </span>
              <span className="text-lg font-semibold tabular-nums">
                {run !== null && run >= 0 ? formatNumber(run, 0) : "—"}
              </span>
            </div>
          </div>
          <div className="space-y-1.5">
            <label htmlFor="trip-km-end" className="text-sm font-medium">
              {t("daily_use.km_log.km_end")}
            </label>
            <Input
              id="trip-km-end"
              type="number"
              inputMode="numeric"
              min={Number(trip.km_start)}
              value={kmEnd}
              onChange={(e) => setKmEnd(e.target.value)}
              placeholder={t("trip.km_end_placeholder", {
                km: formatNumber(trip.km_start, 0),
              })}
              className="h-12 text-lg tabular-nums"
            />
            {run !== null && run > LONG_TRIP_KM ? (
              <p className="text-xs text-warning" role="status">
                {t("trip.km_run_check", { km: formatNumber(run, 0) })}
              </p>
            ) : null}
          </div>
          <LocationPicker
            key={`arrive-${trip.id}`}
            value={where}
            onChange={setWhere}
            label={t("trip.arrived_at")}
            idPrefix="arrive"
          />
          <Button
            type="button"
            size="lg"
            className="h-14 w-full text-base"
            onClick={arrive}
            disabled={busy || !locationReady(where)}
          >
            <Flag className="size-5" /> {t("trip.arrive")}
          </Button>
          <div className="flex justify-center">
            <ConfirmDialog
              trigger={
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="text-muted-foreground"
                >
                  <X /> {t("trip.cancel")}
                </Button>
              }
              title={t("trip.cancel_title")}
              description={t("trip.cancel_confirm")}
              confirmLabel={t("trip.cancel")}
              destructive
              onConfirm={cancel}
            />
          </div>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className={cn(inDialog && FLAT)}>
      <CardHeader className="gap-1">
        <CardTitle className="flex items-center gap-2 text-base">
          <Navigation className="size-4" aria-hidden="true" />{" "}
          {t("trip.start_title")}
        </CardTitle>
        <CardDescription>{t("trip.start_hint")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="space-y-1.5">
          <p className="text-sm font-medium">{t("trip.assignment")}</p>
          {assignments.length === 0 ? (
            <p className="rounded-lg border border-dashed p-3 text-sm text-muted-foreground" role="status">
              {t("trip.no_assignment")}
            </p>
          ) : (
            <div id="trip-request" role="radiogroup" aria-label={t("trip.assignment")} className="grid gap-2">
              {(showAll || !assignment ? assignments : [assignment]).map((a) => (
                <AssignmentCard key={a.request_id} a={a} selected={a.request_id === requestId} onSelect={() => setRequestId(a.request_id)} />
              ))}
              {!showAll && assignment && assignments.length > 1 ? (
                <button type="button" className="justify-self-start text-xs font-medium text-primary underline-offset-2 hover:underline" onClick={() => setShowAll(true)}>
                  {t("trip.change_assignment")}
                </button>
              ) : null}
            </div>
          )}
        </div>
        <div className="grid grid-cols-2 gap-3 text-sm">
          <div className="rounded-lg bg-muted/60 p-3">
            <span className="block text-xs text-muted-foreground">
              {t("daily_use.km_log.km_start")}
            </span>
            <span className="text-lg font-semibold tabular-nums">
              {kmStart !== null && kmStart !== undefined
                ? formatNumber(kmStart, 0)
                : "—"}
            </span>
          </div>
          <div className="rounded-lg bg-muted/60 p-3">
            <span className="flex items-center gap-1 text-xs text-muted-foreground">
              <Timer className="size-3" aria-hidden="true" />{" "}
              {t("daily_use.km_log.departure_time")}
            </span>
            <span className="text-lg font-semibold tabular-nums">
              {clock(now)}
            </span>
          </div>
        </div>
        <LocationPicker
          key="depart"
          value={where}
          onChange={setWhere}
          label={t("trip.leaving_from")}
          idPrefix="depart"
        />
        <Button
          type="button"
          size="lg"
          className="h-14 w-full text-base"
          onClick={depart}
          disabled={busy || !assignment || !locationReady(where)}
        >
          <Navigation className="size-5" /> {t("trip.depart")}
        </Button>
        {assignment ? (
          <div className="flex justify-center">
            <ConfirmDialog
              trigger={
                <Button type="button" variant="outline" size="sm" disabled={busy}>
                  <Flag /> {t("trip.end_assignment")}
                </Button>
              }
              title={t("trip.end_title")}
              description={t("trip.end_confirm", { trips: String(assignment.trips) })}
              confirmLabel={t("trip.end_assignment")}
              onConfirm={endAssignment}
            />
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}
