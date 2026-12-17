-- Vehicle chat (Daily use > Trip requests > Chat): a group chat per department where staff request
-- vehicles and the responsible people answer.
--   * One group per department (people with no department share one group, named after the company).
--   * Members: the people of the department who may use trip requests, and the responsible people:
--     those who approve trip requests for that department or for the whole company.
--   * "Request a vehicle" in a group fills the trip request form; the request is saved and submitted as a
--     real trip request and shows in the group as a card. Its approval, rejection and the vehicle and driver
--     given are posted to the group, and the card shows the current status.
--   * A new message tells the other members in the app, one notice per group until read.
-- Replaces the message thread inside each trip request (20270116007300): its messages, notices and the
-- trip driver's view of the request go.
-- Re-runnable.

drop trigger if exists request_messages_notify on public.request_messages;
drop trigger if exists request_messages_fill on public.request_messages;
drop table if exists public.request_messages;
drop function if exists public.request_messages_notify();
drop function if exists public.request_messages_fill();
drop function if exists public.trip_chat_people(uuid);
drop policy if exists vehicle_requests_trip_driver on public.vehicle_requests;
drop function if exists public.is_trip_driver(uuid);
delete from public.notifications where kind = 'message' and link like '/daily-use/trip-requests/%';

create table if not exists public.chat_groups (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id),
  department text,
  created_at timestamptz not null default now()
);
create unique index if not exists chat_groups_department_key on public.chat_groups (company_id, coalesce(department, ''));
grant select on public.chat_groups to authenticated;
grant all on public.chat_groups to service_role;

create table if not exists public.chat_messages (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id),
  group_id uuid not null references public.chat_groups(id) on delete cascade,
  author_id uuid references public.profiles(id),
  author_name text not null default '',
  -- text: typed; request: a trip request made in the chat; status: what happened to that request.
  kind text not null default 'text' check (kind in ('text', 'request', 'status')),
  body text not null default '' check (length(body) <= 2000),
  vehicle_request_id uuid references public.vehicle_requests(id) on delete cascade,
  meta jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  check (kind <> 'text' or length(trim(body)) > 0),
  check (kind = 'text' or vehicle_request_id is not null)
);
create index if not exists chat_messages_group_idx on public.chat_messages (group_id, created_at);
create unique index if not exists chat_messages_request_card on public.chat_messages (vehicle_request_id) where kind = 'request';
grant select, insert on public.chat_messages to authenticated;
grant all on public.chat_messages to service_role;

create table if not exists public.chat_reads (
  group_id uuid not null references public.chat_groups(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  read_at timestamptz not null default now(),
  primary key (group_id, user_id)
);
grant select on public.chat_reads to authenticated;
grant all on public.chat_reads to service_role;

-- ---------------------------------------------------------------------------
-- Members
-- ---------------------------------------------------------------------------
create or replace function public.chat_member_ids(p_group uuid)
returns setof uuid language sql stable security definer set search_path = public as $$
  select p.id
  from public.chat_groups g
  join public.profiles p on p.company_id = g.company_id and p.is_active
  where g.id = p_group
    and (
      -- The department's own people who may use trip requests.
      (coalesce(nullif(trim(p.department), ''), '') = coalesce(g.department, '')
        and public.permission_scope_for(p.id, 'daily_use.trip_requests', 'view') is not null)
      -- The responsible people: approvers of trip requests for the whole company, or for this department.
      or public.permission_scope_for(p.id, 'daily_use.trip_requests', 'approve') = 'all'
      or (public.permission_scope_for(p.id, 'daily_use.trip_requests', 'approve') = 'department'
        and coalesce(nullif(trim(p.department), ''), '') = coalesce(g.department, ''))
    );
$$;
revoke execute on function public.chat_member_ids(uuid) from public, anon, authenticated;

create or replace function public.chat_is_member(p_group uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select auth.uid() is not null and exists (select 1 from public.chat_member_ids(p_group) m where m = auth.uid());
$$;
grant execute on function public.chat_is_member(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Access
-- ---------------------------------------------------------------------------
alter table public.chat_groups enable row level security;
drop policy if exists chat_groups_select on public.chat_groups;
create policy chat_groups_select on public.chat_groups for select to authenticated
  using (company_id = public.my_company_id() and public.chat_is_member(id));

alter table public.chat_messages enable row level security;
drop policy if exists chat_messages_select on public.chat_messages;
create policy chat_messages_select on public.chat_messages for select to authenticated
  using (company_id = public.my_company_id() and public.chat_is_member(group_id));
-- Members type messages; request cards and status lines are written by the chat itself.
drop policy if exists chat_messages_insert on public.chat_messages;
create policy chat_messages_insert on public.chat_messages for insert to authenticated
  with check (kind = 'text' and vehicle_request_id is null and author_id = auth.uid() and public.chat_is_member(group_id));

alter table public.chat_reads enable row level security;
drop policy if exists chat_reads_select on public.chat_reads;
create policy chat_reads_select on public.chat_reads for select to authenticated using (user_id = auth.uid());

-- Who wrote it and the group's company.
create or replace function public.chat_messages_fill()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.kind = 'text' then new.author_id := coalesce(auth.uid(), new.author_id); end if;
  if new.author_id is not null then
    select full_name into new.author_name from public.profiles where id = new.author_id;
  end if;
  new.author_name := coalesce(nullif(trim(new.author_name), ''), '');
  select company_id into new.company_id from public.chat_groups where id = new.group_id;
  new.body := trim(new.body);
  new.created_at := now();
  return new;
end;
$$;
revoke execute on function public.chat_messages_fill() from public, anon, authenticated;
drop trigger if exists chat_messages_fill on public.chat_messages;
create trigger chat_messages_fill before insert on public.chat_messages
  for each row execute function public.chat_messages_fill();

-- ---------------------------------------------------------------------------
-- The caller's groups (made for each department on first use), last message and unread count.
-- ---------------------------------------------------------------------------
create or replace function public.chat_my_groups()
returns table (id uuid, name text, department text, members integer, last_body text, last_kind text, last_author text, last_at timestamptz, unread integer)
language plpgsql security definer set search_path = public as $$
declare
  v_company uuid := public.my_company_id();
begin
  if v_company is null then return; end if;
  insert into public.chat_groups (company_id, department)
  select distinct v_company, nullif(trim(p.department), '')
  from public.profiles p
  where p.company_id = v_company and p.is_active
  on conflict do nothing;

  return query
  select g.id,
         coalesce(g.department, c.name)::text,
         g.department,
         (select count(*)::integer from public.chat_member_ids(g.id)),
         l.body, l.kind, l.author_name, l.created_at,
         (select count(*)::integer from public.chat_messages m
           where m.group_id = g.id and m.author_id is distinct from auth.uid()
             and m.created_at > coalesce((select r.read_at from public.chat_reads r where r.group_id = g.id and r.user_id = auth.uid()), '-infinity'))
  from public.chat_groups g
  join public.companies c on c.id = g.company_id
  left join lateral (select m.body, m.kind, m.author_name, m.created_at from public.chat_messages m where m.group_id = g.id order by m.created_at desc limit 1) l on true
  where g.company_id = v_company and public.chat_is_member(g.id)
  order by l.created_at desc nulls last, g.department nulls first;
end;
$$;
revoke execute on function public.chat_my_groups() from public, anon;
grant execute on function public.chat_my_groups() to authenticated;

-- The members of a group the caller is in (for the group's header).
create or replace function public.chat_group_people(p_group uuid)
returns table (id uuid, full_name text, responsible boolean)
language sql stable security definer set search_path = public as $$
  select p.id, p.full_name, public.permission_scope_for(p.id, 'daily_use.trip_requests', 'approve') in ('all', 'department')
  from public.chat_member_ids(p_group) m
  join public.profiles p on p.id = m
  where public.chat_is_member(p_group)
  order by 3 desc, p.full_name;
$$;
revoke execute on function public.chat_group_people(uuid) from public, anon;
grant execute on function public.chat_group_people(uuid) to authenticated;

-- Opening a group reads it (and its notice).
create or replace function public.chat_mark_read(p_group uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.chat_is_member(p_group) then return; end if;
  insert into public.chat_reads (group_id, user_id, read_at) values (p_group, auth.uid(), now())
  on conflict (group_id, user_id) do update set read_at = now();
  update public.notifications set read_at = now()
  where user_id = auth.uid() and kind = 'message' and read_at is null and link = '/daily-use/chat?group=' || p_group;
end;
$$;
revoke execute on function public.chat_mark_read(uuid) from public, anon;
grant execute on function public.chat_mark_read(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Request a vehicle from the chat: the trip request (saved by the caller with the trip request form) is
-- submitted and shown in the group as a card.
-- ---------------------------------------------------------------------------
create or replace function public.chat_request_vehicle(p_group uuid, p_request uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  r public.vehicle_requests%rowtype;
  v_id uuid;
begin
  if not public.chat_is_member(p_group) then
    raise exception 'You are not in this chat group.' using errcode = '42501';
  end if;
  select * into r from public.vehicle_requests where id = p_request and deleted_at is null;
  if not found or r.company_id is distinct from public.my_company_id()
     or auth.uid() not in (coalesce(r.created_by, r.requester_id), coalesce(r.requester_id, r.created_by)) then
    raise exception 'Trip request not found.' using errcode = 'P0002';
  end if;
  if exists (select 1 from public.chat_messages where vehicle_request_id = p_request and kind = 'request') then
    raise exception 'This trip request is already in the chat.' using errcode = '23505';
  end if;
  if r.status = 'draft' then
    perform public.submit_request('vehicle_requests', p_request);
    select * into r from public.vehicle_requests where id = p_request;
  end if;
  insert into public.chat_messages (group_id, author_id, kind, body, vehicle_request_id, meta)
  values (p_group, auth.uid(), 'request', coalesce(r.purpose, ''), p_request, jsonb_build_object(
    'status', r.status, 'requester_name', r.requester_name, 'trip_type', r.trip_type, 'destination', r.destination,
    'date_needed', r.date_needed, 'date_to', r.date_to, 'time_from', r.time_from, 'time_to', r.time_to,
    'occupants', r.occupants, 'purpose_type', r.purpose_type))
  returning id into v_id;
  return v_id;
end;
$$;
revoke execute on function public.chat_request_vehicle(uuid, uuid) from public, anon;
grant execute on function public.chat_request_vehicle(uuid, uuid) to authenticated;

-- What happens to a request made in the chat is posted to its group, and its card shows the status.
create or replace function public.chat_request_status()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_card public.chat_messages%rowtype;
begin
  if new.status is not distinct from old.status then return null; end if;
  select * into v_card from public.chat_messages where vehicle_request_id = new.id and kind = 'request';
  if not found then return null; end if;
  update public.chat_messages set meta = meta || jsonb_build_object('status', new.status) where id = v_card.id;
  insert into public.chat_messages (group_id, author_id, kind, body, vehicle_request_id, meta)
  values (v_card.group_id, auth.uid(), 'status', coalesce(case when new.status = 'rejected' then new.rejection_reason end, ''), new.id,
    jsonb_build_object('status', new.status, 'destination', new.destination, 'requester_name', new.requester_name));
  return null;
end;
$$;
revoke execute on function public.chat_request_status() from public, anon, authenticated;
drop trigger if exists chat_request_status on public.vehicle_requests;
create trigger chat_request_status after update of status on public.vehicle_requests
  for each row execute function public.chat_request_status();

create or replace function public.chat_request_assigned()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_group uuid;
begin
  if new.vehicle_request_id is null or new.deleted_at is not null then return null; end if;
  select group_id into v_group from public.chat_messages where vehicle_request_id = new.vehicle_request_id and kind = 'request';
  if v_group is null then return null; end if;
  insert into public.chat_messages (group_id, author_id, kind, body, vehicle_request_id, meta)
  select v_group, auth.uid(), 'status', '', new.vehicle_request_id,
    jsonb_build_object('status', 'assigned', 'vehicle', v.registration, 'driver', d.full_name, 'driver_phone', d.phone, 'destination', r.destination, 'requester_name', r.requester_name)
  from public.vehicle_requests r
  left join public.vehicles v on v.id = new.vehicle_id
  left join public.drivers d on d.id = new.driver_id
  where r.id = new.vehicle_request_id;
  return null;
end;
$$;
revoke execute on function public.chat_request_assigned() from public, anon, authenticated;
drop trigger if exists chat_request_assigned on public.vehicle_assignments;
create trigger chat_request_assigned after insert on public.vehicle_assignments
  for each row execute function public.chat_request_assigned();

-- ---------------------------------------------------------------------------
-- Notices: one unread notice per member and group; a newer message updates it.
-- ---------------------------------------------------------------------------
create or replace function public.chat_messages_notify()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_link text := '/daily-use/chat?group=' || new.group_id;
  v_group text;
  v_body text;
begin
  select coalesce(g.department, c.name) into v_group from public.chat_groups g join public.companies c on c.id = g.company_id where g.id = new.group_id;
  v_body := case new.kind
    when 'request' then coalesce(nullif(new.author_name, ''), 'Someone') || ' requested a vehicle'
      || coalesce(' to ' || nullif(trim(new.meta ->> 'destination'), ''), '') || coalesce(' on ' || to_char((new.meta ->> 'date_needed')::date, 'DD Mon YYYY'), '')
    when 'status' then 'Trip request' || coalesce(' of ' || nullif(new.meta ->> 'requester_name', ''), '') || coalesce(' to ' || nullif(trim(new.meta ->> 'destination'), ''), '') || ': '
      || case new.meta ->> 'status'
           when 'assigned' then concat_ws(', ', new.meta ->> 'vehicle', new.meta ->> 'driver') || ' given'
           else replace(coalesce(new.meta ->> 'status', ''), '_', ' ') end
    else coalesce(nullif(new.author_name, ''), 'Someone') || ': ' || left(new.body, 140)
  end;
  update public.notifications n
  set body = v_body, created_at = now()
  where n.link = v_link and n.kind = 'message' and n.read_at is null
    and n.user_id is distinct from new.author_id
    and n.user_id in (select public.chat_member_ids(new.group_id));
  insert into public.notifications (company_id, user_id, kind, title, body, link)
  select new.company_id, u, 'message', 'Chat: ' || coalesce(v_group, ''), v_body, v_link
  from public.chat_member_ids(new.group_id) u
  where u is distinct from new.author_id
    and not exists (select 1 from public.notifications n where n.user_id = u and n.link = v_link and n.kind = 'message' and n.read_at is null);
  return null;
end;
$$;
revoke execute on function public.chat_messages_notify() from public, anon, authenticated;
drop trigger if exists chat_messages_notify on public.chat_messages;
create trigger chat_messages_notify after insert on public.chat_messages
  for each row execute function public.chat_messages_notify();

-- ---------------------------------------------------------------------------
-- Menu: Daily use > Trip requests > Chat (covered by the trip request permissions).
-- ---------------------------------------------------------------------------
insert into public.resources (key, parent_key, name, label_prefix, path, icon, sort_order, has_reminders, is_request) values
  ('daily_use.trip_requests.chat', 'daily_use.trip_requests', 'Chat', null, '/daily-use/chat', 'message-square', 410, false, false)
on conflict (key) do update set parent_key = excluded.parent_key, name = excluded.name, path = excluded.path, icon = excluded.icon, sort_order = excluded.sort_order;
