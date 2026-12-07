import { PageHeader } from "@/components/shell/page-header";
import { ListExtra } from "@/modules/extras";
import { requirePermission } from "@/lib/auth/session";
import { t } from "@/i18n";

/** Training matrix: the same matrix as the Training Records tab (each driver against the courses
 *  their vehicle class needs). */
export default async function TrainingMatrixPage({ searchParams }: PageProps<"/expenses/trainings/matrix">) {
  await requirePermission("expenses.trainings.matrix", "view");
  const sp = await searchParams;
  return (
    <>
      <PageHeader title={t("expenses.trainings.matrix.title")} description={t("expenses.trainings.matrix.description")} />
      <ListExtra name="training_compliance" searchParams={sp} />
    </>
  );
}
