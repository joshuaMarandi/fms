import Link from "next/link";
import { CalendarDays, ChevronRight, Gauge, type LucideIcon } from "lucide-react";
import { PageHeader } from "@/components/shell/page-header";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requirePermission } from "@/lib/auth/session";
import { t } from "@/i18n";

/** A new rental (a vehicle we hire): charged by the km or by the day, each with its own form. */
export default async function Page() {
  await requirePermission("fleet.rentals", "create");
  const choices: { href: string; title: string; description: string; icon: LucideIcon }[] = [
    { href: "/fleet/rentals/km/new", title: t("rentals.km.new"), description: t("rentals.km.description"), icon: Gauge },
    { href: "/fleet/rentals/daily/new", title: t("rentals.daily.new"), description: t("rentals.daily.description"), icon: CalendarDays },
  ];
  return (
    <>
      <PageHeader title={t("rentals.new")} description={t("rentals.new_description")} />
      <div className="grid gap-4 sm:grid-cols-2">
        {choices.map((c) => (
          <Link key={c.href} href={c.href} className="group rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <Card className="h-full transition-colors group-hover:border-primary">
              <CardHeader className="flex flex-row items-start gap-3">
                <c.icon className="mt-0.5 size-5 shrink-0 text-muted-foreground" />
                <div className="flex-1 space-y-1">
                  <CardTitle>{c.title}</CardTitle>
                  <CardDescription>{c.description}</CardDescription>
                </div>
                <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
              </CardHeader>
            </Card>
          </Link>
        ))}
      </div>
    </>
  );
}
