export type PickedLocation = {
  name: string;
  lat: number | null;
  lng: number | null;
  accuracy: number | null;
  /** gps: from the phone (the name may be corrected); typed: set by hand (pin moved freely, name typed) when GPS fails. */
  source: "gps" | "typed";
};

/** A trip needs the phone's position within this many metres (the database refuses worse). */
export const LOCATION_REQUIRED_M = 100;

/** The position is good enough for a trip: from the phone within LOCATION_REQUIRED_M, or set by hand with the place named. */
export function locationReady(v: PickedLocation) {
  if (v.source === "typed") return v.name.trim() !== "";
  return (
    v.source === "gps" &&
    v.lat !== null &&
    v.lng !== null &&
    v.accuracy !== null &&
    v.accuracy <= LOCATION_REQUIRED_M
  );
}
