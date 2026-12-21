import { PageHeader } from "@/components/shell/page-header";
import { ModuleListPage } from "@/components/modules/module-list-page";
import { requirePermission } from "@/lib/auth/session";
import { t } from "@/i18n";

/** Training records: the mandatory training records straight away (no tabs, no matrix here). */
export default async function Page({ searchParams }: PageProps<"/expenses/trainings/mandatory">) {
  await requirePermission("expenses.trainings.mandatory", "view");
  const sp = await searchParams;
  return (
    <>
      <PageHeader title={t("training.records_title")} description={t("training.records_description")} />
      <ModuleListPage moduleKey="expenses.trainings.mandatory" searchParams={sp} embedded />
    </>
  );
}
