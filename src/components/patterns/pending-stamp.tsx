import { cn } from "@/lib/utils";
import { t } from "@/i18n";

export type PendingStep = { step: string; label: string; kind: "verify" | "approve" };

/** Solid colours, one per kind, so the authoriser sees at a glance what is asked of them. */
const TONES = {
  verify: "bg-[#1f5fbf] text-white",
  approve: "bg-[#c2410c] text-white",
} as const;

/**
 * Rectangular stamp for the person a request waits on: "New request awaiting your verification" or
 * "... approval". Only that person sees it, and it goes once they have acted.
 */
export function PendingStamp({ pending, className }: { pending: PendingStep; className?: string }) {
  const verify = pending.kind === "verify";
  return (
    <div
      role="img"
      aria-label={verify ? t("stamp.awaiting_verification_full") : t("stamp.awaiting_approval_full")}
      className={cn("rounded-md p-1 shadow-md select-none", TONES[pending.kind], className)}
      style={{ printColorAdjust: "exact", WebkitPrintColorAdjust: "exact" }}
    >
      <div className="rounded-[4px] border-2 border-white/90 px-3 py-2 text-center">
        <p className="text-[0.7rem] font-bold tracking-[0.18em] uppercase opacity-95">{t("stamp.new_request")}</p>
        <p className="mt-0.5 text-base leading-tight font-black tracking-wide uppercase">{verify ? t("stamp.awaiting_verification") : t("stamp.awaiting_approval")}</p>
        <p className="mt-1 border-t border-white/60 pt-1 text-[0.7rem] font-semibold">{pending.label}</p>
      </div>
    </div>
  );
}
