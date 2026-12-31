"use client";

import * as React from "react";
import type { Circle, Map as LeafletMap, Marker } from "leaflet";
import "leaflet/dist/leaflet.css";
import { LocateFixed, MapPin } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn, formatNumber } from "@/lib/utils";
import { t } from "@/i18n";
import { LOCATION_REQUIRED_M, locationReady, type PickedLocation } from "@/lib/location";

export type { PickedLocation };

type GpsState = "locating" | "found" | "denied" | "unavailable" | "unsupported";

/** A fix this close (metres) is as good as it gets: stop listening. */
const GOOD_M = 20;
/** The pin may be moved by hand this far (metres) from the phone's position, no further. */
const PIN_MAX_M = 50;
/** Still no usable position after this long: the driver may set the place by hand. */
const SLOW_MS = 30000;

/** Metres between two positions. */
function distanceM(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const r = 6371000;
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * r * Math.asin(Math.sqrt(h));
}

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
  const [pinTooFar, setPinTooFar] = React.useState(false);
  // No usable GPS: the driver puts the pin anywhere and types the place (saved as set by hand).
  const [manual, setManual] = React.useState(false);
  // Still no position within LOCATION_REQUIRED_M after SLOW_MS: setting it by hand is offered.
  const [slow, setSlow] = React.useState(false);
  const slowTimer = React.useRef(0);
  const manualRef = React.useRef(false);
  // The phone's own position (the pin may be moved only a little from it).
  const fix = React.useRef<{ lat: number; lng: number; accuracy: number } | null>(null);
  const mapEl = React.useRef<HTMLDivElement>(null);
  const map = React.useRef<LeafletMap | null>(null);
  const marker = React.useRef<Marker | null>(null);
  const ring = React.useRef<Circle | null>(null);
  const watch = React.useRef<{ id: number } | null>(null);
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
  const place = React.useCallback(async (lat: number, lng: number, accuracy: number | null, keepName: boolean, source: PickedLocation["source"] = "gps") => {
    changed.current({ ...latest.current, lat, lng, accuracy, source, name: keepName ? latest.current.name : latest.current.name || coords(lat, lng) });
    marker.current?.setLatLng([lat, lng]);
    ring.current?.setLatLng([lat, lng]).setRadius(accuracy ?? 0);
    if (source === "gps") map.current?.setView([lat, lng], accuracy !== null && accuracy > 1000 ? 13 : Math.max(map.current.getZoom(), 16));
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
    watch.current = null;
  }, []);

  // Listens to the phone until it gives a fix within GOOD_M (the first answers are often rough guesses
  // from the network; the GPS fix comes later). The position counts from LOCATION_REQUIRED_M; until then
  // the driver is shown how close it is. The place is named once the position counts.
  const locate = React.useCallback(() => {
    if (!("geolocation" in navigator)) {
      setGps("unsupported");
      return;
    }
    stopWatch();
    setGps("locating");
    setPinTooFar(false);
    manualRef.current = false;
    setManual(false);
    setSlow(false);
    window.clearTimeout(slowTimer.current);
    slowTimer.current = window.setTimeout(() => {
      if (!locationReady(latest.current)) setSlow(true);
    }, SLOW_MS);
    fix.current = null;
    if (latest.current.source === "typed") changed.current({ ...latest.current, source: "gps", accuracy: null });
    let best: GeolocationCoordinates | null = null;
    let named = false;
    const id = navigator.geolocation.watchPosition(
      (p) => {
        if (best && p.coords.accuracy >= best.accuracy) return;
        best = p.coords;
        const accuracy = Math.round(best.accuracy);
        fix.current = { lat: best.latitude, lng: best.longitude, accuracy };
        if (accuracy <= LOCATION_REQUIRED_M) {
          setGps("found");
          // Named once (a later, closer fix keeps the name).
          void place(best.latitude, best.longitude, accuracy, named || typed.current);
          named = true;
        } else {
          // Not good enough yet: the pin follows, the driver waits.
          changed.current({ ...latest.current, lat: best.latitude, lng: best.longitude, accuracy, source: "gps" });
          marker.current?.setLatLng([best.latitude, best.longitude]);
          ring.current?.setLatLng([best.latitude, best.longitude]).setRadius(best.accuracy);
          map.current?.setView([best.latitude, best.longitude], best.accuracy > 1000 ? 13 : 16);
        }
        if (accuracy <= GOOD_M) stopWatch();
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          stopWatch();
          setGps("denied");
        } else if (!best) {
          // No answer yet (timeout, no signal): keep listening, and say so.
          setGps("unavailable");
        }
      },
      { enableHighAccuracy: true, timeout: 30000, maximumAge: 0 },
    );
    watch.current = { id };
  }, [place, stopWatch]);

  // Location blocked for the site, then allowed again (in the browser's site settings): start again.
  React.useEffect(() => {
    if (!navigator.permissions?.query) return;
    let status: PermissionStatus | null = null;
    const onChange = () => {
      if (status?.state === "granted") locate();
      else if (status?.state === "denied") setGps("denied");
    };
    void navigator.permissions.query({ name: "geolocation" }).then((s) => {
      status = s;
      if (s.state === "denied") setGps("denied");
      s.addEventListener("change", onChange);
    }).catch(() => {});
    return () => status?.removeEventListener("change", onChange);
  }, [locate]);

  // The driver sets the place by hand: the pin goes anywhere, the name is typed (or looked up).
  const startManual = React.useCallback(() => {
    stopWatch();
    window.clearTimeout(slowTimer.current);
    manualRef.current = true;
    setManual(true);
    setPinTooFar(false);
    ring.current?.setRadius(0);
    changed.current({ ...latest.current, accuracy: null, source: "typed" });
  }, [stopWatch]);

  // A hand-set position: only near the phone's own (PIN_MAX_M), else the pin goes back.
  // Set by hand (no usable GPS): anywhere.
  const moveTo = React.useCallback((lat: number, lng: number) => {
    if (manualRef.current) {
      void place(lat, lng, null, typed.current, "typed");
      return;
    }
    const f = fix.current;
    if (!f || f.accuracy > LOCATION_REQUIRED_M) {
      const back = latest.current.lat !== null && latest.current.lng !== null ? [latest.current.lat, latest.current.lng] as [number, number] : null;
      if (back) marker.current?.setLatLng(back);
      return;
    }
    if (distanceM(f, { lat, lng }) > PIN_MAX_M) {
      setPinTooFar(true);
      const back: [number, number] = latest.current.lat !== null && latest.current.lng !== null ? [latest.current.lat, latest.current.lng] : [f.lat, f.lng];
      marker.current?.setLatLng(back);
      return;
    }
    setPinTooFar(false);
    stopWatch();
    setGps("found");
    void place(lat, lng, f.accuracy, false);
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
          const p = pin.getLatLng();
          moveTo(p.lat, p.lng);
        });
        m.on("click", (e) => moveTo(e.latlng.lat, e.latlng.lng));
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
      window.clearTimeout(slowTimer.current);
      map.current?.remove();
      map.current = null;
      marker.current = null;
      ring.current = null;
    };
  }, [locate, moveTo, stopWatch]);

  const ready = locationReady(value);
  const noGps = !ready;
  const offerManual = !manual && !ready && (slow || gps === "denied" || gps === "unavailable" || gps === "unsupported" || mapFailed);
  const status = manual
    ? value.name.trim()
      ? t("trip.gps.manual_set")
      : t("trip.gps.manual_hint")
    : gps === "denied"
      ? t("trip.gps.denied")
      : gps === "unsupported"
        ? t("trip.gps.unsupported")
        : ready
          ? pinTooFar
            ? t("trip.gps.pin_too_far", { m: String(PIN_MAX_M) })
            : t("trip.gps.found_accuracy", { m: formatNumber(value.accuracy ?? 0, 0) })
          : value.accuracy !== null
            ? t("trip.gps.improving", { m: formatNumber(value.accuracy, 0), need: String(LOCATION_REQUIRED_M) })
            : gps === "unavailable"
              ? t("trip.gps.unavailable")
              : t("trip.gps.locating");

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-medium">{label}</span>
        <Button type="button" variant="ghost" size="sm" className="h-8" onClick={locate} disabled={gps === "locating" && !manual}>
          <LocateFixed /> {t("trip.gps.again")}
        </Button>
      </div>
      <div className={cn("relative overflow-hidden rounded-lg border bg-muted", mapFailed && "hidden")}>
        <div ref={mapEl} className="z-0 h-48 w-full sm:h-56" role="application" aria-label={t("trip.gps.map")} />
      </div>
      <p className={cn("flex items-start gap-1.5 text-xs", noGps || pinTooFar ? "text-warning" : manual ? "text-muted-foreground" : "text-success")} role="status">
        <MapPin className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
        <span>
          {status}
          {mapFailed && !noGps ? ` ${t("trip.gps.no_map")}` : ""}
        </span>
      </p>
      {offerManual ? (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-dashed p-3 text-sm">
          <span className="flex-1 text-muted-foreground">{t("trip.gps.manual_offer")}</span>
          <Button type="button" size="sm" variant="outline" onClick={startManual}>
            <MapPin /> {t("trip.gps.manual_button")}
          </Button>
        </div>
      ) : null}
      {gps === "denied" && !manual ? (
        <div className="space-y-2 rounded-lg border border-warning/40 bg-warning-bg p-3 text-sm text-warning" role="alert">
          <p className="font-semibold">{t("trip.gps.denied_title")}</p>
          <ol className="list-decimal space-y-1 pl-5">
            <li>{t("trip.gps.denied_step1")}</li>
            <li>{t("trip.gps.denied_step2")}</li>
            <li>{t("trip.gps.denied_step3")}</li>
          </ol>
          <Button type="button" size="sm" onClick={locate}>
            <LocateFixed /> {t("trip.gps.try_again")}
          </Button>
        </div>
      ) : null}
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
          onChange({ ...value, name: e.target.value, source: manual ? "typed" : "gps" });
        }}
        className="h-11 text-base sm:text-sm"
        autoComplete="off"
      />
    </div>
  );
}
