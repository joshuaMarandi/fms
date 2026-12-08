import { ModuleListPage } from "@/components/modules/module-list-page";

/** Fleet expenses: read from Vehicle operations (nothing is added here; a record opens there). */
export default async function Page({ searchParams }: PageProps<"/expenses/wash-cost">) {
  const sp = await searchParams;
  return <ModuleListPage moduleKey="expenses.washing.cost" searchParams={sp} />;
}
