-- Developer role and maintenance mode.
-- A developer (a system owner given the Developer role on Settings > System owners) can put the whole
-- app in maintenance mode. While it is on, only developers use the app: everyone else sees the
-- maintenance screen, and the database refuses their reads and writes (permission_scope_for returns
-- nothing), so a tab left open cannot change data mid-maintenance. Owners may still switch it off,
-- so the app can never be left locked with no one able to open it.

alter table public.roles add column if not exists is_developer boolean not null default false;

insert into public.roles (id, company_id, name, description, is_system, is_owner, is_admin, is_developer)
select '22222222-2222-2222-2222-000000000011', null, 'Developer',
       'Builds and maintains the system. Can put the app in maintenance mode and keeps using it while it is on.',
       true, false, false, true
where not exists (select 1 from public.roles where company_id is null and lower(name) = 'developer');
update public.roles set is_developer = true, is_system = true where company_id is null and lower(name) = 'developer';

create or replace function public.is_developer_user(p_user uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select p_user is not null and exists (
    select 1 from public.user_roles ur join public.roles r on r.id = ur.role_id
    where ur.user_id = p_user and r.is_developer
  );
$$;

create or replace function public.is_developer()
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_developer_user(auth.uid());
$$;

-- Only owners give or take the Developer role (admins never can).
create or replace function public.user_roles_developer_guard()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from public.roles where id = coalesce(new.role_id, old.role_id) and is_developer) then
    if auth.uid() is not null and not public.is_owner() then
      raise exception 'Only a system owner can give or take the Developer role' using errcode = '42501', hint = 'permission_denied';
    end if;
  end if;
  return coalesce(new, old);
end;
$$;
drop trigger if exists user_roles_developer_guard on public.user_roles;
create trigger user_roles_developer_guard before insert or update or delete on public.user_roles
  for each row execute function public.user_roles_developer_guard();

-- ---------------------------------------------------------------------------
-- Maintenance switch (one row)
-- ---------------------------------------------------------------------------
create table if not exists public.app_maintenance (
  id boolean primary key default true check (id),
  is_on boolean not null default false,
  message text,
  ends_at timestamptz,
  started_at timestamptz,
  started_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now(),
  updated_by uuid
);
insert into public.app_maintenance (id) values (true) on conflict (id) do nothing;
alter table public.app_maintenance enable row level security;
-- No policies: read through maintenance_state(), changed through set_maintenance().
revoke all on public.app_maintenance from anon, authenticated;
grant all on public.app_maintenance to service_role;

create or replace function public.maintenance_on()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select is_on from public.app_maintenance where id), false);
$$;

-- What the app shows: is it on, the message, the expected end, and whether this user may still work.
create or replace function public.maintenance_state()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'on', coalesce(m.is_on, false),
    'message', m.message,
    'ends_at', m.ends_at,
    'started_at', m.started_at,
    'started_by', (select full_name from public.profiles where id = m.started_by),
    'is_developer', public.is_developer(),
    'is_owner', auth.uid() is not null and public.is_owner())
  from (select 1) x left join public.app_maintenance m on m.id;
$$;
grant execute on function public.maintenance_state() to anon, authenticated;

create or replace function public.set_maintenance(p_on boolean, p_message text default null, p_ends_at timestamptz default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_before jsonb;
begin
  if auth.uid() is null then
    raise exception 'Sign in first' using errcode = '42501', hint = 'permission_denied';
  end if;
  -- Developers switch it on and off; an owner may only switch it off (the way out if no developer can).
  if not (public.is_developer() or (not p_on and public.is_owner())) then
    raise exception 'Only a developer can change maintenance mode' using errcode = '42501', hint = 'permission_denied';
  end if;
  select to_jsonb(m) into v_before from public.app_maintenance m where id;
  update public.app_maintenance set
    is_on = coalesce(p_on, false),
    message = case when p_on then nullif(trim(p_message), '') else message end,
    ends_at = case when p_on then p_ends_at else null end,
    started_at = case when p_on and not is_on then now() when p_on then started_at else null end,
    started_by = case when p_on and not is_on then auth.uid() when p_on then started_by else null end,
    updated_at = now(),
    updated_by = auth.uid()
  where id;
  perform public.audit_write(case when p_on then 'maintenance_on' else 'maintenance_off' end, 'app_maintenance', 'app',
    v_before, (select to_jsonb(m) from public.app_maintenance m where id), null);
end;
$$;
grant execute on function public.set_maintenance(boolean, text, timestamptz) to authenticated;

-- Owners: who among the users is a developer, and giving or taking the role.
create or replace function public.platform_developers()
returns setof uuid language plpgsql stable security definer set search_path = public as $$
begin
  perform public.assert_owner();
  return query select distinct ur.user_id from public.user_roles ur join public.roles r on r.id = ur.role_id where r.is_developer;
end;
$$;
grant execute on function public.platform_developers() to authenticated;

create or replace function public.set_developer(p_user uuid, p_on boolean)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_role uuid;
begin
  if auth.uid() is null or not public.is_owner() then
    raise exception 'Only a system owner can give or take the Developer role' using errcode = '42501', hint = 'permission_denied';
  end if;
  select id into v_role from public.roles where company_id is null and is_developer order by name limit 1;
  if v_role is null then
    raise exception 'The Developer role is missing' using errcode = 'P0002', hint = 'not_found';
  end if;
  if p_on then
    insert into public.user_roles (user_id, role_id, is_primary) values (p_user, v_role, false) on conflict do nothing;
  else
    -- Never leave the app in maintenance with no developer left.
    if public.maintenance_on() and not exists (
      select 1 from public.user_roles ur join public.roles r on r.id = ur.role_id
      where r.is_developer and ur.user_id <> p_user
    ) then
      raise exception 'Switch maintenance mode off first: this is the last developer' using errcode = '42501', hint = 'last_developer';
    end if;
    delete from public.user_roles where user_id = p_user and role_id = v_role;
  end if;
end;
$$;
grant execute on function public.set_developer(uuid, boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- The lock: while maintenance is on, no one but a developer gets any permission.
-- Same as migration 6, plus the maintenance check first.
-- ---------------------------------------------------------------------------
create or replace function public.permission_scope_for(p_user uuid, p_resource text, p_action public.permission_action)
returns public.grant_scope language plpgsql stable security definer set search_path = public as $$
declare
  v_scope public.grant_scope;
  v_company uuid;
begin
  if p_user is null then
    return null;
  end if;

  if public.maintenance_on() and not public.is_developer_user(p_user) then
    return null;
  end if;

  if exists (
    select 1 from public.user_roles ur join public.roles r on r.id = ur.role_id
    where ur.user_id = p_user and r.is_owner
  ) then
    return 'all'::public.grant_scope;
  end if;

  select company_id into v_company from public.profiles where id = p_user and is_active;
  if v_company is null or not public.company_access_ok(v_company) or not public.package_allows(v_company, p_resource) then
    return null;
  end if;

  with best as (
    select distinct on (ur.role_id)
      ur.role_id, g.actions, g.scope
    from public.user_roles ur
    join public.role_grants g on g.role_id = ur.role_id
    where ur.user_id = p_user
      and (g.resource_key = p_resource or starts_with(p_resource, g.resource_key || '.'))
    order by ur.role_id, length(g.resource_key) desc
  )
  select max(scope) into v_scope
  from best
  where p_action = any(actions);

  return v_scope;
end;
$$;
