import { ModuleListPage } from "@/components/modules/module-list-page";

/** Fleet expenses: read from Vehicle operations (nothing is added here; a record opens there). */
export default async function Page({ searchParams }: PageProps<"/expenses/misc-records">) {
  const sp = await searchParams;
  return <ModuleListPage moduleKey="expenses.misc.records" searchParams={sp} />;
}
