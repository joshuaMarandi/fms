import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { t, hasKey } from "@/i18n";

/** One solid colour per request status. */
const COLOUR: Record<string, string> = {
  draft: "bg-muted-foreground text-background",
  submitted: "bg-[#1f567a] text-white",
  approved: "bg-success text-on-success",
  completed: "bg-success text-on-success",
  rejected: "bg-danger text-on-danger",
  cancelled: "bg-muted-foreground text-background",
};

/** The request's current status (Submitted, Approved...) as a solid badge, the same on every request card. */
export function RequestStatusBadge({ status, label, className }: { status: string | null | undefined; label?: string; className?: string }) {
  if (!status) return null;
  const text = label ?? (hasKey(`status.${status}`) ? t(`status.${status}`) : status.replace(/_/g, " "));
  return (
    <Badge className={cn("h-6 rounded-full px-2.5 text-xs font-semibold", COLOUR[status] ?? "bg-muted-foreground text-background", className)} aria-label={`${t("common.status")}: ${text}`}>
      {text}
    </Badge>
  );
}
