import { PenLine } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { VERIFY_TABLES } from "@/lib/approval-steps";
import { cn, formatDate } from "@/lib/utils";
import { t } from "@/i18n";

export type RequestAction = {
  action: "created" | "submitted" | "resubmitted" | "approved" | "rejected";
  step: string | null;
  step_label: string | null;
  at: string;
  name: string | null;
  /** The person's role when they acted. */
  role: string | null;
  reason: string | null;
  via: "app" | "link" | null;
  signature: { name?: string; image?: string; signed_at?: string } | null;
};

const TONE: Record<string, string> = {
  created: "bg-muted text-foreground",
  submitted: "bg-[#3a3d3c] text-white",
  resubmitted: "bg-[#3a3d3c] text-white",
  approved: "bg-success text-on-success",
  verified: "bg-[#1f5fbf] text-white",
  rejected: "bg-danger text-on-danger",
};

/** The action's word: an approval at a verification step (or on a verified table) reads "Verified". */
function wordOf(table: string, a: RequestAction) {
  if (a.action === "approved" && (VERIFY_TABLES.has(table) || /verif/i.test(a.step_label ?? ""))) return "verified";
  return a.action;
}

/**
 * Who did what on a request, and when: every doer on every request page, each with their name, their
 * role at the time and their signature.
 */
export function ActionHistory({ table, actions, className }: { table: string; actions: RequestAction[]; className?: string }) {
  return (
    <Card className={className}>
      <CardHeader>
        <CardTitle className="text-base">{t("history.title")}</CardTitle>
        <CardDescription>{t("history.description")}</CardDescription>
      </CardHeader>
      <CardContent>
        {actions.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("history.empty")}</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="font-bold text-foreground">{t("history.col.action")}</TableHead>
                <TableHead className="font-bold text-foreground">{t("history.col.step")}</TableHead>
                <TableHead className="font-bold text-foreground">{t("history.col.date")}</TableHead>
                <TableHead className="font-bold text-foreground">{t("history.col.signed_by")}</TableHead>
                <TableHead className="font-bold text-foreground">{t("history.col.signature")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {actions.map((a, i) => {
                const word = wordOf(table, a);
                return (
                  <TableRow key={`${a.at}-${i}`} className="align-top">
                    <TableCell>
                      <span className={cn("inline-flex rounded-md px-2 py-0.5 text-xs font-semibold whitespace-nowrap", TONE[word])}>{t(`history.action.${word}`)}</span>
                      {a.action === "rejected" && a.reason ? (
                        <p className="mt-1 max-w-64 text-xs whitespace-normal text-muted-foreground">
                          {t("history.reason")}: {a.reason}
                        </p>
                      ) : null}
                    </TableCell>
                    <TableCell className="whitespace-normal">{a.action === "created" ? "" : (a.step_label ?? "")}</TableCell>
                    <TableCell className="whitespace-nowrap">
                      {formatDate(a.at, true)}
                      {a.via === "link" ? <span className="block text-xs text-muted-foreground">{t("history.via_link")}</span> : null}
                    </TableCell>
                    <TableCell className="whitespace-normal">
                      <span className="block font-medium">{a.name || t("history.unknown")}</span>
                      {a.role ? <span className="block text-xs text-muted-foreground">{a.role}</span> : null}
                    </TableCell>
                    <TableCell>
                      {a.signature?.image ? (
                        // eslint-disable-next-line @next/next/no-img-element -- a drawn signature is a data URL (nothing for next/image to optimise)
                        <img src={a.signature.image} alt={t("history.signature_of", { name: a.signature.name ?? a.name ?? "" })} className="h-9 w-auto rounded bg-white" />
                      ) : a.signature ? (
                        <span className="inline-flex items-center gap-1 text-xs text-success">
                          <PenLine className="size-4" aria-hidden="true" /> {t("history.signed")}
                        </span>
                      ) : (
                        <span className="text-xs text-muted-foreground">—</span>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}
