import { ModuleListPage } from "@/components/modules/module-list-page";

export default async function Page({ searchParams }: PageProps<"/fleet/rentals/km">) {
  const sp = await searchParams;
  return <ModuleListPage moduleKey="fleet.rentals.km" searchParams={sp} />;
}
