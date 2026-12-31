"use client";

import * as React from "react";
import Link from "next/link";
import Image from "next/image";
import { usePathname } from "next/navigation";
import { ChevronRight } from "lucide-react";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  useSidebar,
} from "@/components/ui/sidebar";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { usePermissions } from "@/components/permissions/provider";
import { buildResourceTree, can, filterTree, packageAllows, type ResourceNode } from "@/lib/permissions";
import { MENU_EXTRAS, REMOVED_KEYS } from "@/lib/nav/menu-trail";
import { cn } from "@/lib/utils";
import { DynamicIcon } from "./icon";
import { LinkPending } from "./link-pending";
import { NavLink } from "./nav-link";
import { ProfileBlock } from "./profile-menu";
import { useWaitingRequests, waitingUnder } from "./waiting-requests";
import { t, hasKey } from "@/i18n";

export type SidebarCounts = { pendingApprovals: number; openAnomalies: number; pendingRegistrations?: number };

function resourceLabel(node: ResourceNode) {
  const key = `resource.${node.key}`;
  return hasKey(key) ? t(key) : node.name;
}

function basePath(path: string | null) {
  return path ? path.split("?")[0]! : "";
}

export function AppSidebar({ counts }: { counts: SidebarCounts; companies?: { id: string; name: string }[] }) {
  const { permissions, session } = usePermissions();
  const pathname = usePathname();
  const { setOpenMobile } = useSidebar();

  const tree = React.useMemo(() => {
    const all = buildResourceTree(permissions.resources);
    // Developers and owners: Maintenance mode, last under Settings (a page of its own, not a permission).
    const withMaintenance = (nodes: ResourceNode[]): ResourceNode[] => {
      if (!session.isDeveloper && !session.isOwner) return nodes;
      return nodes.map((n) =>
        n.key === "settings" && !n.children.some((c) => c.key === "settings.maintenance")
          ? { ...n, children: [...n.children, { ...n, key: "settings.maintenance", parent_key: "settings", name: "Maintenance mode", label_prefix: null, path: "/settings/maintenance", icon: "wrench", sort_order: 9999, children: [] }] }
          : n,
      );
    };
    return withMaintenance(buildTree());
    function buildTree(): ResourceNode[] {
    if (session.platformMode) {
      // Owner on the platform: management pages only, as flat top-level items.
      const platform = all.find((n) => n.key === "platform");
      const settings = all.find((n) => n.key === "settings");
      const items = (platform?.children ?? []).map((c) => ({ ...c, children: [] }));
      const setting = settings ? [{ ...settings, children: settings.children.filter((c) => c.key === "settings.owners" || c.key === "settings.roles" || c.key === "settings.audit" || c.key === "settings.templates") }] : [];
      return [...items, ...setting];
    }
    // Fleet database and Driver details open one page each (tabs).
    const SINGLE_PAGE = new Set(["fleet", "drivers"]);
    // Fleet safety drops down to the inspections, trainings and safety records.
    // Mobilization records are the vehicles' inspection status, so they follow that permission.
    const MOBILIZATION: ResourceNode = { ...MENU_EXTRAS.find((x) => x.key === "inspections.mobilization")!, children: [] };
    // Vehicle operations: the fuel log (fuel issued) sits after Fuel request, under the same permission.
    const FUEL_LOG: ResourceNode = { ...MENU_EXTRAS.find((x) => x.key === "daily_use.fuel_issues")!, children: [] };
    const withMobilization = (n: ResourceNode): ResourceNode => {
      if (n.key === "daily_use" && n.children.some((c) => c.key === "daily_use.fuel_log")) {
        return { ...n, children: [...n.children, FUEL_LOG].sort((a, b) => a.sort_order - b.sort_order) };
      }
      // Fleet safety: mobilization inspection sits between daily pre-start and third-party.
      if (n.key !== "fleet_safety" || !can(permissions, "fleet.inspection_status", "view")) return n;
      const children = [...n.children, MOBILIZATION].sort((a, b) => a.sort_order - b.sort_order);
      return { ...n, children };
    };
    // System owners is managed from the owner's own settings only.
    const noOwners = (nodes: ResourceNode[]): ResourceNode[] => nodes.filter((n) => n.key !== "settings.owners").map((n) => ({ ...n, children: noOwners(n.children) }));
    const visible = noOwners(filterTree(permissions, all))
      .filter((n) => n.key !== "platform")
      .map((n) => (SINGLE_PAGE.has(n.key) ? { ...n, children: [] } : withMobilization(n)));
    // Removed from the system: never shown, even where the database still lists them.
    // Old groups kept only for their permissions (no page, nothing under them) stay out of the menu.
    const prune = (nodes: ResourceNode[]): ResourceNode[] => nodes.filter((n) => !REMOVED_KEYS.has(n.key)).map((n) => ({ ...n, children: prune(n.children) })).filter((n) => n.path || n.children.length > 0);
    // Fleet database drops down to its tabs: Vehicle fleet, Drivers (the driver details) and Vehicle rentals.
    const fleetGroup = (nodes: ResourceNode[]): ResourceNode[] => {
      const fleet = nodes.find((n) => n.key === "fleet");
      const drivers = nodes.find((n) => n.key === "drivers");
      const rentals = can(permissions, "fleet.rentals", "view");
      if (!fleet || (!drivers && !rentals)) return nodes;
      const tab = (key: string, path: string | null, order: number): ResourceNode => ({ ...fleet, key, parent_key: "fleet", path, sort_order: fleet.sort_order * 10 + order, children: [] });
      return nodes
        .filter((n) => n.key !== "drivers")
        .map((n) =>
          n.key === "fleet"
            ? {
                ...n,
                children: [
                  tab("fleet.tab.vehicles", fleet.path, 1),
                  ...(drivers ? [{ ...tab("fleet.tab.drivers", drivers.path, 2), icon: drivers.icon }] : []),
                  // Vehicle rentals: its own permission (under Fleet database).
                  ...(rentals ? [tab("fleet.tab.rentals", "/fleet/rentals", 3)] : []),
                ],
              }
            : n,
        );
    };
    if (!session.isOwner) return fleetGroup(prune(visible));
    // Owner inside a company: show exactly the modules in that company's package.
    // A group such as Fleet safety stays when any page under it is in the package.
    const keep = (nodes: ResourceNode[]): ResourceNode[] =>
      nodes.map((n) => ({ ...n, children: keep(n.children) })).filter((n) => packageAllows(permissions.packageKeys, n.key) || n.children.length > 0);
    return fleetGroup(prune(keep(visible)));
    }
  }, [permissions, session.platformMode, session.isOwner, session.isDeveloper]);

  const isActive = (path: string | null) => {
    const p = basePath(path);
    if (!p) return false;
    if (p === "/dashboard" || p === "/settings") return pathname === p;
    // Vehicle fleet (/fleet) is not open on Vehicle rentals (/fleet/rentals).
    if (p === "/fleet" && (pathname === "/fleet/rentals" || pathname.startsWith("/fleet/rentals/"))) return false;
    return pathname === p || pathname.startsWith(p + "/");
  };

  const groupActive = (node: ResourceNode) =>
    isActive(node.path) || node.children.some((c) => isActive(c.path) || c.children.some((g) => isActive(g.path)));

  // One group open at a time: opening another closes the one open. The group of the page shown opens
  // when the page changes.
  const activeGroup = tree.find((n) => n.children.length > 0 && groupActive(n))?.key ?? null;
  const [openGroup, setOpenGroup] = React.useState<string | null>(activeGroup);
  const [lastPath, setLastPath] = React.useState(pathname);
  if (pathname !== lastPath) {
    setLastPath(pathname);
    if (activeGroup) setOpenGroup(activeGroup);
  }

  // Requests waiting on this person, counted on the page they open from (like unread messages on an
  // app icon) and added up on its group.
  const { items: waiting } = useWaitingRequests();
  const pathsOf = (n: ResourceNode): (string | null)[] => [n.path, ...n.children.flatMap(pathsOf)];
  const waitingFor = (n: ResourceNode) => {
    const c = waitingUnder(waiting, pathsOf(n));
    return c > 0 ? c : null;
  };

  const badgeFor = (node: ResourceNode) => {
    const key = node.key;
    const w = waitingFor(node);
    if (w) return w;
    if (key === "fleet_safety") return counts.openAnomalies > 0 ? counts.openAnomalies : null;
    if (key === "platform.registrations") return (counts.pendingRegistrations ?? 0) > 0 ? counts.pendingRegistrations! : null;
    return null;
  };

  return (
    <Sidebar collapsible="icon" className="border-r-0">
      <SidebarHeader className="gap-2">
        <Link href={session.platformMode ? "/platform" : "/dashboard"} className="flex items-center gap-2 rounded-md px-1 py-1.5 outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring" onClick={() => setOpenMobile(false)}>
          {session.brand?.logoUrl && !session.platformMode ? (
            // eslint-disable-next-line @next/next/no-img-element -- small company logo from our own API, cached by the browser
            <img src={session.brand.logoUrl} alt="" className="size-8 shrink-0 rounded-md bg-white object-contain p-0.5" />
          ) : (
            <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-white p-0.5">
              <Image src="/brand/fms-mark.png" alt="" width={256} height={90} className="h-auto w-full" />
            </span>
          )}
          <span className="min-w-0 group-data-[collapsible=icon]:hidden">
            <span className="block truncate text-sm font-semibold leading-tight">{session.platformMode ? t("platform.sidebar_title") : session.companyName ?? t("app.short_name")}</span>
            <span className="block truncate text-xs opacity-75">{session.platformMode ? t("platform.sidebar_subtitle") : t("app.name")}</span>
          </span>
        </Link>
      </SidebarHeader>

      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupContent>
            <SidebarMenu className="gap-1.5">
              {tree.map((node) => {
                const label = resourceLabel(node);
                const numbered = label;
                const badge = badgeFor(node);
                const isWaiting = !!waitingFor(node);

                if (node.children.length === 0) {
                  return (
                    <SidebarMenuItem key={node.key}>
                      <SidebarMenuButton asChild isActive={isActive(node.path)} tooltip={numbered} className="h-10 data-active:bg-sidebar-active data-active:text-sidebar-accent-foreground">
                        <NavLink href={node.path ?? "#"} onClick={() => setOpenMobile(false)}>
                          <DynamicIcon icon={node.icon} />
                          <span>{numbered}</span>
                          <LinkPending />
                        </NavLink>
                      </SidebarMenuButton>
                      {badge ? (
                        <SidebarMenuBadge className={isWaiting ? COUNT_BADGE : "bg-warning-bg text-warning"} aria-label={isWaiting ? t("nav.waiting_count", { count: badge }) : `${badge}`}>
                          {badge}
                        </SidebarMenuBadge>
                      ) : null}
                    </SidebarMenuItem>
                  );
                }

                return (
                  <Collapsible key={node.key} asChild open={openGroup === node.key} onOpenChange={(o) => setOpenGroup(o ? node.key : null)} className="group/collapsible">
                    <SidebarMenuItem>
                      <CollapsibleTrigger asChild>
                        <SidebarMenuButton tooltip={numbered} isActive={isActive(node.path) && pathname === basePath(node.path)} className="h-10 data-active:bg-sidebar-active data-active:text-sidebar-accent-foreground">
                          <DynamicIcon icon={node.icon} />
                          <span>{numbered}</span>
                          <ChevronRight className="ml-auto transition-transform duration-200 group-data-[state=open]/collapsible:rotate-90" aria-hidden="true" />
                        </SidebarMenuButton>
                      </CollapsibleTrigger>
                      {badge ? (
                        <SidebarMenuBadge className={cn("right-8", isWaiting ? COUNT_BADGE : "bg-warning-bg text-warning")} aria-label={isWaiting ? t("nav.waiting_count", { count: badge }) : node.key === "fleet_safety" ? t("nav.open_anomalies", { count: badge }) : t("nav.pending_approvals", { count: badge })}>
                          {badge}
                        </SidebarMenuBadge>
                      ) : null}
                      <CollapsibleContent>
                        <SidebarMenuSub className="gap-1 py-1">
                          {node.children.map((child) => (
                            <SidebarMenuSubItem key={child.key}>
                              <SidebarMenuSubButton asChild isActive={isActive(child.path)} className="h-9 data-active:bg-sidebar-active data-active:text-sidebar-accent-foreground">
                                <NavLink href={child.path ?? node.path ?? "#"} onClick={() => setOpenMobile(false)}>
                                  <span>{resourceLabel(child)}</span>
                                  <LinkPending />
                                  <WaitingCount count={waitingFor(child)} />
                                </NavLink>
                              </SidebarMenuSubButton>
                              {child.key !== "daily_use.trip_requests" && child.children.filter((g) => g.path).length > 0 ? (
                                <SidebarMenuSub className="mr-0 gap-1 border-l-0 pl-4">
                                  {child.children
                                    .filter((g) => g.path)
                                    .map((g) => (
                                      <SidebarMenuSubItem key={g.key}>
                                        <SidebarMenuSubButton asChild size="sm" isActive={isActive(g.path) && pathname === basePath(g.path)} className="h-8 data-active:bg-sidebar-active data-active:text-sidebar-accent-foreground">
                                          <NavLink href={g.path ?? ""} onClick={() => setOpenMobile(false)}>
                                            <span>{resourceLabel(g)}</span>
                                            <LinkPending />
                                            <WaitingCount count={waitingFor(g)} />
                                          </NavLink>
                                        </SidebarMenuSubButton>
                                      </SidebarMenuSubItem>
                                    ))}
                                </SidebarMenuSub>
                              ) : null}
                            </SidebarMenuSubItem>
                          ))}
                        </SidebarMenuSub>
                      </CollapsibleContent>
                    </SidebarMenuItem>
                  </Collapsible>
                );
              })}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>

      <SidebarFooter>
        <ProfileBlock variant="sidebar" />
      </SidebarFooter>
    </Sidebar>
  );
}

/** Solid round count, like unread messages on an app icon. */
const COUNT_BADGE = "rounded-full bg-destructive px-1.5 font-bold text-white peer-hover/menu-button:text-white peer-data-[active=true]/menu-button:text-white dark:text-on-danger";

function WaitingCount({ count }: { count: number | null }) {
  if (!count) return null;
  return (
    <span className="ml-auto flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-destructive px-1.5 text-xs font-bold text-white tabular-nums dark:text-on-danger" aria-label={t("nav.waiting_count", { count })}>
      {count > 99 ? "99+" : count}
    </span>
  );
}
