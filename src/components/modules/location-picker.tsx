"use client";

import * as React from "react";
import type { Circle, Map as LeafletMap, Marker } from "leaflet";
import "leaflet/dist/leaflet.css";
import { LocateFixed, MapPin } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn, formatNumber } from "@/lib/utils";
import { t } from "@/i18n";

export type PickedLocation = {
  name: string;
  lat: number | null;
  lng: number | null;
  accuracy: number | null;
  /** gps: from the phone (the name may be corrected); typed: no position, the place typed in. */
  source: "gps" | "typed";
};

type GpsState = "locating" | "found" | "denied" | "unavailable" | "unsupported";

/** A GPS fix this close (metres) is good: stop listening. */
const GOOD_M = 25;
/** Worse than this (metres): not GPS (network or Wi-Fi guess), the driver is warned. */
const ROUGH_M = 100;
/** How long to keep listening for a better fix (a phone's GPS often needs a few seconds). */
const LISTEN_MS = 20000;

const DEFAULT_CENTER: [number, number] = [-6.7924, 39.2083];
// Map pictures: OpenStreetMap's own servers refuse apps ("Access blocked") and CARTO now needs a key,
// so the default is Esri's street map (no key). Another provider can be set with NEXT_PUBLIC_MAP_TILES
// (a {z}/{x}/{y} address) and its credit with NEXT_PUBLIC_MAP_ATTRIBUTION.
const TILES = process.env.NEXT_PUBLIC_MAP_TILES || "https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}";
const TILES_CREDIT = process.env.NEXT_PUBLIC_MAP_ATTRIBUTION || "Tiles &copy; Esri";
// Place names come from OpenStreetMap (Nominatim): its data needs this credit.
const NAMES_CREDIT = "Names &copy; OpenStreetMap contributors";

/** A short name for a position (street, area, town), or null when it cannot be had. */
async function placeName(lat: number, lng: number, signal?: AbortSignal): Promise<string | null> {
  try {
    const res = await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=18&addressdetails=1&lat=${lat}&lon=${lng}`, { signal, headers: { Accept: "application/json" } });
    if (!res.ok) return null;
    const j = (await res.json()) as { name?: string; display_name?: string; address?: Record<string, string> };
    const a = j.address ?? {};
    const parts = [j.name || a.amenity || a.building || a.road, a.suburb || a.neighbourhood || a.quarter, a.city || a.town || a.village || a.county];
    const name = [...new Set(parts.filter(Boolean))].join(", ");
    return name || (j.display_name ? j.display_name.split(",").slice(0, 3).join(",").trim() : null);
  } catch {
    return null;
  }
}
const coords = (lat: number, lng: number) => `${lat.toFixed(5)}, ${lng.toFixed(5)}`;

/**
 * Where the driver is: the phone's position on a map (the pin can be moved), with the place's name filled
 * in. When the position cannot be had (no permission, no signal, no map), the place is typed instead.
 */
export function LocationPicker({ value, onChange, label, idPrefix }: { value: PickedLocation; onChange: (v: PickedLocation) => void; label: string; idPrefix: string }) {
  const [gps, setGps] = React.useState<GpsState>("locating");
  const [naming, setNaming] = React.useState(false);
  const [mapFailed, setMapFailed] = React.useState(false);
  const mapEl = React.useRef<HTMLDivElement>(null);
  const map = React.useRef<LeafletMap | null>(null);
  const marker = React.useRef<Marker | null>(null);
  const ring = React.useRef<Circle | null>(null);
  const watch = React.useRef<{ id: number; timer: number } | null>(null);
  // A name typed by the driver is kept when a better fix comes in.
  const typed = React.useRef(false);
  const latest = React.useRef(value);
  const changed = React.useRef(onChange);
  React.useEffect(() => {
    latest.current = value;
    changed.current = onChange;
  });
  const naming$ = React.useRef<AbortController | null>(null);

  // A new position: the pin moves there and the place is named (a name typed by the driver is kept).
  const place = React.useCallback(async (lat: number, lng: number, accuracy: number | null, keepName: boolean) => {
    changed.current({ ...latest.current, lat, lng, accuracy, source: "gps", name: keepName ? latest.current.name : latest.current.name || coords(lat, lng) });
    marker.current?.setLatLng([lat, lng]);
    ring.current?.setLatLng([lat, lng]).setRadius(accuracy ?? 0);
    map.current?.setView([lat, lng], accuracy !== null && accuracy > 1000 ? 13 : Math.max(map.current.getZoom(), 16));
    if (keepName) return;
    naming$.current?.abort();
    const ctrl = new AbortController();
    naming$.current = ctrl;
    setNaming(true);
    // Moving the pin again within 0.8 s replaces this lookup (the free service allows one a second).
    await new Promise((done) => window.setTimeout(done, 800));
    if (ctrl.signal.aborted) return;
    const name = await placeName(lat, lng, ctrl.signal);
    if (ctrl.signal.aborted) return;
    setNaming(false);
    changed.current({ ...latest.current, name: name ?? coords(lat, lng) });
  }, []);

  const stopWatch = React.useCallback(() => {
    if (!watch.current) return;
    navigator.geolocation.clearWatch(watch.current.id);
    window.clearTimeout(watch.current.timer);
    watch.current = null;
  }, []);

  // Listens to the phone for up to 20 seconds and keeps the closest fix: the first answer is often a
  // rough guess from the network, the GPS fix comes a few seconds later. The place is named at the end.
  const locate = React.useCallback(() => {
    if (!("geolocation" in navigator)) {
      setGps("unsupported");
      return;
    }
    stopWatch();
    setGps("locating");
    let best: GeolocationCoordinates | null = null;
    const finish = () => {
      stopWatch();
      if (!best) {
        setGps("unavailable");
        return;
      }
      setGps("found");
      void place(best.latitude, best.longitude, Math.round(best.accuracy), typed.current);
    };
    const id = navigator.geolocation.watchPosition(
      (p) => {
        if (best && p.coords.accuracy >= best.accuracy) return;
        best = p.coords;
        // The pin follows while listening; the name waits for the final fix.
        changed.current({ ...latest.current, lat: best.latitude, lng: best.longitude, accuracy: Math.round(best.accuracy), source: "gps" });
        marker.current?.setLatLng([best.latitude, best.longitude]);
        ring.current?.setLatLng([best.latitude, best.longitude]).setRadius(best.accuracy);
        map.current?.setView([best.latitude, best.longitude], best.accuracy > 1000 ? 13 : 16);
        if (best.accuracy <= GOOD_M) finish();
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          stopWatch();
          setGps("denied");
        }
      },
      { enableHighAccuracy: true, timeout: LISTEN_MS, maximumAge: 0 },
    );
    watch.current = { id, timer: window.setTimeout(finish, LISTEN_MS) };
  }, [place, stopWatch]);

  // The map (loaded in the browser only), then the phone's position.
  React.useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const L = (await import("leaflet")).default;
        if (cancelled || !mapEl.current) return;
        const start: [number, number] = latest.current.lat !== null && latest.current.lng !== null ? [latest.current.lat, latest.current.lng] : DEFAULT_CENTER;
        const m = L.map(mapEl.current, { zoomControl: true, attributionControl: true }).setView(start, latest.current.lat !== null ? 16 : 12);
        const tiles = L.tileLayer(TILES, { maxZoom: 19, maxNativeZoom: 18, attribution: `${TILES_CREDIT} | ${NAMES_CREDIT}` }).addTo(m);
        let tileErrors = 0;
        tiles.on("tileerror", () => {
          tileErrors++;
          if (tileErrors > 6) setMapFailed(true);
        });
        const icon = L.divIcon({
          className: "",
          html: '<div style="width:22px;height:22px;border-radius:9999px;background:var(--primary);border:3px solid white;box-shadow:0 1px 4px rgba(0,0,0,.4)"></div>',
          iconSize: [22, 22],
          iconAnchor: [11, 11],
        });
        ring.current = L.circle(start, { radius: 0, className: "fill-primary stroke-primary", weight: 1, fillOpacity: 0.12, interactive: false }).addTo(m);
        const pin = L.marker(start, { icon, draggable: true, keyboard: false }).addTo(m);
        // Moving the pin (or tapping the map) corrects the position.
        pin.on("dragend", () => {
          stopWatch();
          setGps("found");
          const p = pin.getLatLng();
          void place(p.lat, p.lng, null, false);
        });
        m.on("click", (e) => {
          stopWatch();
          setGps("found");
          void place(e.latlng.lat, e.latlng.lng, null, false);
        });
        map.current = m;
        marker.current = pin;
        // The map's box may still be settling (a dialog or card opening).
        window.setTimeout(() => m.invalidateSize(), 200);
      } catch {
        setMapFailed(true);
      }
    })();
    const first = window.setTimeout(locate, 0);
    return () => {
      cancelled = true;
      window.clearTimeout(first);
      naming$.current?.abort();
      stopWatch();
      map.current?.remove();
      map.current = null;
      marker.current = null;
      ring.current = null;
    };
  }, [locate, place, stopWatch]);

  const rough = gps === "found" && value.accuracy !== null && value.accuracy > ROUGH_M;
  const noGps = gps === "denied" || gps === "unavailable" || gps === "unsupported" || rough;
  const status =
    gps === "locating"
      ? value.accuracy
        ? t("trip.gps.improving", { m: formatNumber(value.accuracy, 0) })
        : t("trip.gps.locating")
      : rough
        ? t("trip.gps.rough", { m: formatNumber(value.accuracy ?? 0, 0) })
        : gps === "found"
        ? value.accuracy
          ? t("trip.gps.found_accuracy", { m: formatNumber(value.accuracy, 0) })
          : t("trip.gps.found")
        : gps === "denied"
          ? t("trip.gps.denied")
          : t("trip.gps.unavailable");

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-medium">{label}</span>
        <Button type="button" variant="ghost" size="sm" className="h-8" onClick={locate} disabled={gps === "locating"}>
          <LocateFixed /> {t("trip.gps.again")}
        </Button>
      </div>
      <div className={cn("relative overflow-hidden rounded-lg border bg-muted", mapFailed && "hidden")}>
        <div ref={mapEl} className="z-0 h-48 w-full sm:h-56" role="application" aria-label={t("trip.gps.map")} />
      </div>
      <p className={cn("flex items-center gap-1.5 text-xs", noGps ? "text-warning" : "text-muted-foreground")} role="status">
        <MapPin className="size-3.5 shrink-0" aria-hidden="true" />
        {status}
        {mapFailed && !noGps ? ` ${t("trip.gps.no_map")}` : ""}
      </p>
      <label htmlFor={`${idPrefix}-place`} className="sr-only">
        {label}
      </label>
      <Input
        id={`${idPrefix}-place`}
        value={value.name}
        placeholder={naming ? t("trip.gps.naming") : t("trip.gps.type_place")}
        onChange={(e) => {
          naming$.current?.abort();
          setNaming(false);
          typed.current = e.target.value.trim() !== "";
          onChange({ ...value, name: e.target.value, source: value.lat !== null ? "gps" : "typed" });
        }}
        className="h-11 text-base sm:text-sm"
        autoComplete="off"
      />
    </div>
  );
}
