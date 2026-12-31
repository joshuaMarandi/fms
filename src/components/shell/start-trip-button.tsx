"use client";

import * as React from "react";
import dynamic from "next/dynamic";
import { Navigation } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { useCan, useSession } from "@/components/permissions/provider";
import { cn } from "@/lib/utils";
import { t } from "@/i18n";

// Loaded only when a driver opens the dialog: other users never download it.
const DriverTripPanel = dynamic(() => import("@/components/modules/driver-trip-panel").then((m) => m.DriverTripPanel), {
  ssr: false,
  loading: () => <div className="h-40 animate-pulse rounded-xl bg-muted/40" />,
});

/**
 * A button that opens the driver's trip: Depart (Naondoka) or, on the way, Arrive (Nimefika).
 * Each trip is saved to that day's Daily kilometre log of the vehicle.
 */
export function TripDialogButton({
  label,
  size = "sm",
  className,
  requestId,
}: {
  label: string;
  size?: "sm" | "lg";
  className?: string;
  /** Start a trip for this assignment (vehicle request): chosen already in the dialog. */
  requestId?: string;
}) {
  const session = useSession();
  const can = useCan();
  const [open, setOpen] = React.useState(false);
  if (!session.driverId || !can("daily_use.km_log", "create")) return null;
  return (
    <>
      <Button type="button" size={size} className={cn(size === "sm" && "h-9 gap-1.5 px-2.5", className)} onClick={() => setOpen(true)}>
        <Navigation className="size-4" aria-hidden="true" />
        {label}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[92vh] w-[96vw] max-w-[96vw] overflow-y-auto sm:max-w-xl">
          <DialogTitle className="sr-only">{label}</DialogTitle>
          <DialogDescription className="sr-only">{t("trip.start_hint")}</DialogDescription>
          {/* Mounted only while open: the map and the phone's location are asked for then. */}
          {open ? <DriverTripPanel inDialog initialRequest={requestId} onDone={() => setOpen(false)} /> : null}
        </DialogContent>
      </Dialog>
    </>
  );
}

/** Header button for drivers. */
export function StartTripButton() {
  return <TripDialogButton label={t("trip.start_button")} />;
}
