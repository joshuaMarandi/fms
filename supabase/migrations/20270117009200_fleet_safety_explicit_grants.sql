-- Roles and access: the pages under "Fleet safety" (Daily pre-start, Third-party inspection,
-- Mandatory training, Toolbox talks, Training matrix, Incidents, Safety reports) moved there from
-- the Inspections, Safety and Trainings groups. Access still came from grants on those old groups
-- (inherited by key), so drivers saw Fleet safety in the menu while Settings > Roles showed nothing
-- ticked under it. Each such grant is now written on the page itself, with the same actions and
-- scope, so what Settings shows is what the role has. Nobody gains or loses access.

insert into public.role_grants (role_id, resource_key, actions, scope)
select distinct on (g.role_id, r.key) g.role_id, r.key, g.actions, g.scope
from public.resources r
join public.role_grants g on starts_with(r.key, g.resource_key || '.')
where r.parent_key = 'fleet_safety'
  and not exists (select 1 from public.role_grants x where x.role_id = g.role_id and x.resource_key = r.key)
order by g.role_id, r.key, length(g.resource_key) desc
on conflict (role_id, resource_key) do nothing;
