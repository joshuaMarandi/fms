import { PageHeader } from "@/components/shell/page-header";
import { ModuleListPage } from "@/components/modules/module-list-page";
import { UrlTabs } from "@/components/hub/url-tabs";
import { TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ListExtra } from "@/modules/extras";
import { requirePermission } from "@/lib/auth/session";
import { t } from "@/i18n";

/**
 * Training records: two tabs, like a vehicle's page. Mandatory trainings (every training recorded,
 * with its certificates) and the training matrix (each driver against the trainings their vehicle
 * class needs). The tab is kept in the address (?tab=matrix).
 */
export default async function Page({ searchParams }: PageProps<"/expenses/trainings/mandatory">) {
  await requirePermission("expenses.trainings.mandatory", "view");
  const sp = await searchParams;
  return (
    <>
      <PageHeader title={t("training.records_title")} description={t("training.records_description")} />
      <UrlTabs tabs={["records", "matrix"]} defaultTab="records" className="space-y-4">
        <TabsList className="flex w-full flex-wrap justify-start overflow-x-auto">
          <TabsTrigger value="records">{t("training.tab.records")}</TabsTrigger>
          <TabsTrigger value="matrix">{t("training.tab.matrix")}</TabsTrigger>
        </TabsList>
        <TabsContent value="records" className="space-y-4">
          <ModuleListPage moduleKey="expenses.trainings.mandatory" searchParams={sp} embedded />
        </TabsContent>
        <TabsContent value="matrix" className="space-y-4">
          <ListExtra name="training_compliance" searchParams={sp} />
        </TabsContent>
      </UrlTabs>
    </>
  );
}
