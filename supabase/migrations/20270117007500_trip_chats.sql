-- Vehicle chat, per trip (Daily use > Trip requests > Chat): every trip request is a chat, in place of
-- the department groups of 20270116007400.
--   * The chat page lists the trips the person may see (the trip request access rules: their own trips,
--     the trips they approve, the trips they drive), newest activity first; opening one shows its chat.
--   * The people of a trip's chat: the requester, whoever recorded it, the driver given the trip, the
--     people responsible for approving trip requests (company wide, or for the requester's department)
--     and anyone who has written in it.
--   * "Request a vehicle" in the chat saves the trip request form, submits it, and opens its chat.
--   * Approval, rejection and the vehicle and driver given are posted in the trip's chat.
--   * A message tells the others in the app, one notice per trip until read.
-- Re-runnable.

-- The department groups go (messages typed in a group belonged to no trip).
do $$
begin
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'chat_messages' and column_name = 'group_id') then
    drop table public.chat_messages cascade;
    drop table if exists public.chat_reads cascade;
  end if;
end $$;
drop table if exists public.chat_groups cascade;
drop function if exists public.chat_my_groups();
drop function if exists public.chat_group_people(uuid);
drop function if exists public.chat_is_member(uuid) cascade;
drop function if exists public.chat_member_ids(uuid) cascade;
drop function if exists public.chat_request_vehicle(uuid, uuid);
-- Its argument was the group.
do $$ begin
  if exists (select 1 from pg_proc p where p.proname = 'chat_mark_read' and p.pronamespace = 'public'::regnamespace and p.proargnames[1] = 'p_group') then
    drop function public.chat_mark_read(uuid);
  end if;
end $$;
delete from public.notifications where kind = 'message' and link like '/daily-use/chat?group=%';

create table if not exists public.chat_messages (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id),
  vehicle_request_id uuid not null references public.vehicle_requests(id) on delete cascade,
  author_id uuid references public.profiles(id),
  author_name text not null default '',
  -- text: typed; status: what happened to the trip (approved, rejected, vehicle and driver given).
  kind text not null default 'text' check (kind in ('text', 'status')),
  body text not null default '' check (length(body) <= 2000),
  meta jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  check (kind <> 'text' or length(trim(body)) > 0)
);
create index if not exists chat_messages_trip_idx on public.chat_messages (vehicle_request_id, created_at);
grant select, insert on public.chat_messages to authenticated;
grant all on public.chat_messages to service_role;

create table if not exists public.chat_reads (
  vehicle_request_id uuid not null references public.vehicle_requests(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  read_at timestamptz not null default now(),
  primary key (vehicle_request_id, user_id)
);
grant select, insert, update on public.chat_reads to authenticated;
grant all on public.chat_reads to service_role;

-- ---------------------------------------------------------------------------
-- The driver given a trip sees that trip request (read only), so they can follow it and write in its chat.
-- ---------------------------------------------------------------------------
create or replace function public.is_trip_driver(p_request uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.vehicle_assignments a join public.profiles p on p.driver_id = a.driver_id
    where a.vehicle_request_id = p_request and a.deleted_at is null and p.id = auth.uid() and p.is_active);
$$;
grant execute on function public.is_trip_driver(uuid) to authenticated;
drop policy if exists vehicle_requests_trip_driver on public.vehicle_requests;
create policy vehicle_requests_trip_driver on public.vehicle_requests for select to authenticated
  using (deleted_at is null and company_id = public.my_company_id() and public.has_permission('daily_use.trip_requests', 'view') and public.is_trip_driver(id));

-- ---------------------------------------------------------------------------
-- Access: a trip's chat follows the trip request (who may see the trip may read and write its chat).
-- ---------------------------------------------------------------------------
alter table public.chat_messages enable row level security;
drop policy if exists chat_messages_select on public.chat_messages;
create policy chat_messages_select on public.chat_messages for select to authenticated
  using (company_id = public.my_company_id() and exists (select 1 from public.vehicle_requests r where r.id = vehicle_request_id));
-- People type messages; status lines are written by the chat itself.
drop policy if exists chat_messages_insert on public.chat_messages;
create policy chat_messages_insert on public.chat_messages for insert to authenticated
  with check (kind = 'text' and author_id = auth.uid() and exists (select 1 from public.vehicle_requests r where r.id = vehicle_request_id));

alter table public.chat_reads enable row level security;
drop policy if exists chat_reads_select on public.chat_reads;
create policy chat_reads_select on public.chat_reads for select to authenticated using (user_id = auth.uid());
drop policy if exists chat_reads_insert on public.chat_reads;
create policy chat_reads_insert on public.chat_reads for insert to authenticated
  with check (user_id = auth.uid() and exists (select 1 from public.vehicle_requests r where r.id = vehicle_request_id));
drop policy if exists chat_reads_update on public.chat_reads;
create policy chat_reads_update on public.chat_reads for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Who wrote it, and the trip's company.
create or replace function public.chat_messages_fill()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.kind = 'text' then new.author_id := coalesce(auth.uid(), new.author_id); end if;
  if new.author_id is not null then
    select full_name into new.author_name from public.profiles where id = new.author_id;
  end if;
  new.author_name := coalesce(nullif(trim(new.author_name), ''), '');
  select company_id into new.company_id from public.vehicle_requests where id = new.vehicle_request_id;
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
-- The people of a trip's chat (for its notices).
-- ---------------------------------------------------------------------------
create or replace function public.trip_chat_people(p_request uuid)
returns setof uuid language sql stable security definer set search_path = public as $$
  with r as (select * from public.vehicle_requests where id = p_request),
  dept as (select nullif(trim(p.department), '') as d from r join public.profiles p on p.id = r.requester_id)
  select distinct x.id from (
    select r.requester_id as id from r
    union all select r.created_by from r
    union all select p.id from public.vehicle_assignments a join public.profiles p on p.driver_id = a.driver_id
      where a.vehicle_request_id = p_request and a.deleted_at is null
    union all select m.author_id from public.chat_messages m where m.vehicle_request_id = p_request
    union all select p.id from public.profiles p join r on r.company_id = p.company_id
      where p.is_active and (public.permission_scope_for(p.id, 'daily_use.trip_requests', 'approve') = 'all'
        or (public.permission_scope_for(p.id, 'daily_use.trip_requests', 'approve') = 'department'
          and nullif(trim(p.department), '') is not distinct from (select d from dept)))
  ) x
  join public.profiles p on p.id = x.id and p.is_active
  where x.id is not null;
$$;
revoke execute on function public.trip_chat_people(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- The caller's trips (the trip request access rules decide which), newest activity first, with the
-- last message and how many are unread (messages from others; for the requester also the status lines).
-- ---------------------------------------------------------------------------
drop function if exists public.chat_my_trips(text, text, integer);
create or replace function public.chat_my_trips(p_search text default null, p_status text default null, p_limit integer default 100)
returns table (id uuid, requester_name text, destination text, trip_type text, date_needed date, date_to date, time_from time,
  status text, requested_at timestamptz, last_body text, last_kind text, last_author text, last_meta jsonb, last_at timestamptz, unread integer)
language sql stable security invoker set search_path = public as $$
  select r.id, r.requester_name, r.destination, r.trip_type, r.date_needed, r.date_to, r.time_from, r.status::text, r.requested_at,
         l.body, l.kind, l.author_name, l.meta, l.created_at,
         (select count(*)::integer from public.chat_messages m
           where m.vehicle_request_id = r.id and m.author_id is distinct from auth.uid()
             and (m.kind = 'text' or auth.uid() in (r.requester_id, r.created_by))
             and m.created_at > coalesce((select c.read_at from public.chat_reads c where c.vehicle_request_id = r.id and c.user_id = auth.uid()), '-infinity'))
  from public.vehicle_requests r
  left join lateral (select m.body, m.kind, m.author_name, m.meta, m.created_at from public.chat_messages m
    where m.vehicle_request_id = r.id order by m.created_at desc limit 1) l on true
  where r.deleted_at is null
    and (r.status <> 'draft' or r.created_by = auth.uid())
    and (p_status is null or r.status::text = p_status)
    and (coalesce(trim(p_search), '') = '' or r.requester_name ilike '%' || trim(p_search) || '%' or r.destination ilike '%' || trim(p_search) || '%')
  order by greatest(coalesce(l.created_at, r.requested_at), coalesce(r.requested_at, r.created_at)) desc nulls last
  limit least(greatest(coalesce(p_limit, 100), 1), 300);
$$;
revoke execute on function public.chat_my_trips(text, text, integer) from public, anon;
grant execute on function public.chat_my_trips(text, text, integer) to authenticated;

-- Opening a trip's chat reads it (and its notice). Runs under the caller's own access rules.
create or replace function public.chat_mark_read(p_request uuid)
returns void language plpgsql security invoker set search_path = public as $$
begin
  if auth.uid() is null or not exists (select 1 from public.vehicle_requests where id = p_request) then return; end if;
  insert into public.chat_reads (vehicle_request_id, user_id, read_at) values (p_request, auth.uid(), now())
  on conflict (vehicle_request_id, user_id) do update set read_at = now();
  update public.notifications set read_at = now()
  where user_id = auth.uid() and kind = 'message' and read_at is null and link = '/daily-use/chat?trip=' || p_request;
end;
$$;
revoke execute on function public.chat_mark_read(uuid) from public, anon;
grant execute on function public.chat_mark_read(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Request a vehicle from the chat: the trip request (saved by the caller with the trip request form)
-- is submitted.
-- ---------------------------------------------------------------------------
drop function if exists public.chat_request_vehicle(uuid, uuid);
-- Its argument was the group.
do $$ begin
  if exists (select 1 from pg_proc p where p.proname = 'chat_mark_read' and p.pronamespace = 'public'::regnamespace and p.proargnames[1] = 'p_group') then
    drop function public.chat_mark_read(uuid);
  end if;
end $$;
create or replace function public.chat_request_vehicle(p_request uuid)
returns uuid language plpgsql security invoker set search_path = public as $$
declare
  r public.vehicle_requests%rowtype;
begin
  select * into r from public.vehicle_requests where id = p_request and deleted_at is null;
  if not found or auth.uid() not in (coalesce(r.created_by, r.requester_id), coalesce(r.requester_id, r.created_by)) then
    raise exception 'Trip request not found.' using errcode = 'P0002';
  end if;
  if r.status = 'draft' then
    perform public.submit_request('vehicle_requests', p_request);
  end if;
  return p_request;
end;
$$;
revoke execute on function public.chat_request_vehicle(uuid) from public, anon;
grant execute on function public.chat_request_vehicle(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- What happens to a trip is posted in its chat.
-- ---------------------------------------------------------------------------
create or replace function public.chat_request_status()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.status is not distinct from old.status or new.status::text in ('draft', 'submitted') then return null; end if;
  insert into public.chat_messages (vehicle_request_id, author_id, kind, body, meta)
  values (new.id, auth.uid(), 'status', coalesce(case when new.status = 'rejected' then new.rejection_reason end, ''),
    jsonb_build_object('status', new.status));
  return null;
end;
$$;
revoke execute on function public.chat_request_status() from public, anon, authenticated;
drop trigger if exists chat_request_status on public.vehicle_requests;
create trigger chat_request_status after update of status on public.vehicle_requests
  for each row execute function public.chat_request_status();

create or replace function public.chat_request_assigned()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.vehicle_request_id is null or new.deleted_at is not null then return null; end if;
  insert into public.chat_messages (vehicle_request_id, author_id, kind, body, meta)
  select new.vehicle_request_id, auth.uid(), 'status', '',
    jsonb_build_object('status', 'assigned', 'vehicle', v.registration, 'driver', d.full_name, 'driver_phone', d.phone)
  from (select 1) one
  left join public.vehicles v on v.id = new.vehicle_id
  left join public.drivers d on d.id = new.driver_id;
  return null;
end;
$$;
revoke execute on function public.chat_request_assigned() from public, anon, authenticated;
drop trigger if exists chat_request_assigned on public.vehicle_assignments;
create trigger chat_request_assigned after insert on public.vehicle_assignments
  for each row execute function public.chat_request_assigned();

-- ---------------------------------------------------------------------------
-- Notices for typed messages (status changes already send the request's own notices): one unread notice
-- per person and trip; a newer message updates it.
-- ---------------------------------------------------------------------------
create or replace function public.chat_messages_notify()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_link text := '/daily-use/chat?trip=' || new.vehicle_request_id;
  v_title text;
  v_body text := coalesce(nullif(new.author_name, ''), 'Someone') || ': ' || left(new.body, 140);
begin
  if new.kind <> 'text' then return null; end if;
  select 'Trip of ' || coalesce(nullif(trim(r.requester_name), ''), 'a requester')
         || coalesce(' to ' || nullif(trim(r.destination), ''), '') || coalesce(' on ' || to_char(r.date_needed, 'DD Mon'), '')
    into v_title from public.vehicle_requests r where r.id = new.vehicle_request_id;
  update public.notifications n
  set body = v_body, created_at = now()
  where n.link = v_link and n.kind = 'message' and n.read_at is null
    and n.user_id is distinct from new.author_id
    and n.user_id in (select public.trip_chat_people(new.vehicle_request_id));
  insert into public.notifications (company_id, user_id, kind, title, body, link)
  select new.company_id, u, 'message', coalesce(v_title, 'Trip chat'), v_body, v_link
  from public.trip_chat_people(new.vehicle_request_id) u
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
