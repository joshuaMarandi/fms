"use client";

import * as React from "react";
import type { Map as LeafletMap, Marker } from "leaflet";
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

const DEFAULT_CENTER: [number, number] = [-6.7924, 39.2083];
// OpenStreetMap's own tile servers refuse apps ("Access blocked"), so the map pictures come from
// CARTO (OpenStreetMap data). Another provider can be set with NEXT_PUBLIC_MAP_TILES (and its credit).
const TILES = process.env.NEXT_PUBLIC_MAP_TILES || "https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png";
const TILES_CREDIT = process.env.NEXT_PUBLIC_MAP_ATTRIBUTION || '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> &copy; <a href="https://carto.com/attributions">CARTO</a>';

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
    map.current?.setView([lat, lng], Math.max(map.current.getZoom(), 16));
    if (keepName) return;
    naming$.current?.abort();
    const ctrl = new AbortController();
    naming$.current = ctrl;
    setNaming(true);
    const name = await placeName(lat, lng, ctrl.signal);
    if (ctrl.signal.aborted) return;
    setNaming(false);
    changed.current({ ...latest.current, name: name ?? coords(lat, lng) });
  }, []);

  const locate = React.useCallback(() => {
    if (!("geolocation" in navigator)) {
      setGps("unsupported");
      return;
    }
    setGps("locating");
    navigator.geolocation.getCurrentPosition(
      (p) => {
        setGps("found");
        void place(p.coords.latitude, p.coords.longitude, Math.round(p.coords.accuracy), false);
      },
      (err) => setGps(err.code === err.PERMISSION_DENIED ? "denied" : "unavailable"),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 30000 },
    );
  }, [place]);

  // The map (loaded in the browser only), then the phone's position.
  React.useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const L = (await import("leaflet")).default;
        if (cancelled || !mapEl.current) return;
        const start: [number, number] = latest.current.lat !== null && latest.current.lng !== null ? [latest.current.lat, latest.current.lng] : DEFAULT_CENTER;
        const m = L.map(mapEl.current, { zoomControl: true, attributionControl: true }).setView(start, latest.current.lat !== null ? 16 : 12);
        const tiles = L.tileLayer(TILES, { maxZoom: 19, subdomains: "abcd", attribution: TILES_CREDIT }).addTo(m);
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
        const pin = L.marker(start, { icon, draggable: true, keyboard: false }).addTo(m);
        // Moving the pin (or tapping the map) corrects the position.
        pin.on("dragend", () => {
          const p = pin.getLatLng();
          void place(p.lat, p.lng, null, false);
        });
        m.on("click", (e) => void place(e.latlng.lat, e.latlng.lng, null, false));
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
      map.current?.remove();
      map.current = null;
      marker.current = null;
    };
  }, [locate, place]);

  const noGps = gps === "denied" || gps === "unavailable" || gps === "unsupported";
  const status =
    gps === "locating"
      ? t("trip.gps.locating")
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
          onChange({ ...value, name: e.target.value, source: value.lat !== null ? "gps" : "typed" });
        }}
        className="h-11 text-base sm:text-sm"
        autoComplete="off"
      />
    </div>
  );
}
