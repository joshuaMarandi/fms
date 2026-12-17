"use client";

import * as React from "react";
import { Navigation } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { useCan, useSession } from "@/components/permissions/provider";
import { DriverTripPanel } from "@/components/modules/driver-trip-panel";
import { cn } from "@/lib/utils";
import { t } from "@/i18n";

/**
 * A button that opens the driver's trip: Depart (Naondoka) or, on the way, Arrive (Nimefika).
 * Each trip is saved to that day's Daily kilometre log of the vehicle.
 */
export function TripDialogButton({ label, size = "sm", className }: { label: string; size?: "sm" | "lg"; className?: string }) {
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
          {open ? <DriverTripPanel driverId={session.driverId} inDialog onDone={() => setOpen(false)} /> : null}
        </DialogContent>
      </Dialog>
    </>
  );
}

/** Header button for drivers. */
export function StartTripButton() {
  return <TripDialogButton label={t("trip.start_button")} />;
}
