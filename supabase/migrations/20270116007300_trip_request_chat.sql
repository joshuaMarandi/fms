-- Trip request chat: each trip request (vehicle request) has a message thread. The requester, the fleet
-- managers who approve trip requests and the driver given the trip write there (pickup point, delays,
-- changes). Anyone who can see the request can read and write in its thread; messages are kept (never
-- changed or removed). A new message tells the others in the app, one notice per thread until read.
-- Re-runnable.

create table if not exists public.request_messages (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id),
  vehicle_request_id uuid not null references public.vehicle_requests(id) on delete cascade,
  author_id uuid not null references public.profiles(id),
  author_name text not null default '',
  body text not null check (length(trim(body)) between 1 and 2000),
  created_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index if not exists request_messages_request_idx on public.request_messages (vehicle_request_id, created_at) where deleted_at is null;
grant select, insert on public.request_messages to authenticated;
grant all on public.request_messages to service_role;

alter table public.request_messages enable row level security;
-- The thread follows the request: the request's own access rules decide who sees it.
drop policy if exists request_messages_select on public.request_messages;
create policy request_messages_select on public.request_messages for select to authenticated
  using (deleted_at is null and company_id = public.my_company_id()
    and exists (select 1 from public.vehicle_requests r where r.id = vehicle_request_id));
drop policy if exists request_messages_insert on public.request_messages;
create policy request_messages_insert on public.request_messages for insert to authenticated
  with check (author_id = auth.uid() and company_id = public.my_company_id()
    and exists (select 1 from public.vehicle_requests r where r.id = vehicle_request_id));

-- Who wrote it, and the company of the request.
create or replace function public.request_messages_fill()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  new.author_id := coalesce(auth.uid(), new.author_id);
  select full_name into new.author_name from public.profiles where id = new.author_id;
  new.author_name := coalesce(nullif(trim(new.author_name), ''), 'User');
  select company_id into new.company_id from public.vehicle_requests where id = new.vehicle_request_id;
  new.body := trim(new.body);
  new.created_at := now();
  return new;
end;
$$;
revoke execute on function public.request_messages_fill() from public, anon, authenticated;
drop trigger if exists request_messages_fill on public.request_messages;
create trigger request_messages_fill before insert on public.request_messages
  for each row execute function public.request_messages_fill();

-- The people in a trip request's thread: the requester, the driver given the trip, the fleet managers
-- (those who approve trip requests) and everyone who has written in it.
create or replace function public.trip_chat_people(p_request uuid)
returns setof uuid language sql stable security definer set search_path = public as $$
  select distinct x.id from (
    select r.requester_id as id from public.vehicle_requests r where r.id = p_request
    union all select r.created_by from public.vehicle_requests r where r.id = p_request
    union all select p.id from public.vehicle_assignments a join public.profiles p on p.driver_id = a.driver_id
      where a.vehicle_request_id = p_request and a.deleted_at is null
    union all select m.author_id from public.request_messages m where m.vehicle_request_id = p_request and m.deleted_at is null
    union all select p.id from public.profiles p join public.vehicle_requests r on r.company_id = p.company_id
      where r.id = p_request and p.is_active and public.permission_scope_for(p.id, 'daily_use.trip_requests', 'approve') is not null
  ) x
  join public.profiles p on p.id = x.id and p.is_active
  where x.id is not null;
$$;
revoke execute on function public.trip_chat_people(uuid) from public, anon, authenticated;

create or replace function public.request_messages_notify()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_link text := '/daily-use/trip-requests/' || new.vehicle_request_id;
  v_title text;
begin
  select 'Message on the trip request to ' || coalesce(nullif(trim(r.destination), ''), to_char(r.date_needed, 'DD Mon YYYY'))
    into v_title from public.vehicle_requests r where r.id = new.vehicle_request_id;
  -- One unread notice per person and thread: a newer message updates it.
  update public.notifications n
  set body = new.author_name || ': ' || left(new.body, 140), created_at = now()
  where n.link = v_link and n.kind = 'message' and n.read_at is null and n.user_id <> new.author_id
    and n.user_id in (select public.trip_chat_people(new.vehicle_request_id));
  insert into public.notifications (company_id, user_id, kind, title, body, link)
  select new.company_id, u, 'message', coalesce(v_title, 'Message on a trip request'), new.author_name || ': ' || left(new.body, 140), v_link
  from public.trip_chat_people(new.vehicle_request_id) u
  where u <> new.author_id
    and not exists (select 1 from public.notifications n where n.user_id = u and n.link = v_link and n.kind = 'message' and n.read_at is null);
  return null;
end;
$$;
revoke execute on function public.request_messages_notify() from public, anon, authenticated;
drop trigger if exists request_messages_notify on public.request_messages;
create trigger request_messages_notify after insert on public.request_messages
  for each row execute function public.request_messages_notify();

-- The driver given a trip sees that trip request (read only), so they can follow it and write in its thread.
create or replace function public.is_trip_driver(p_request uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.vehicle_assignments a join public.profiles p on p.driver_id = a.driver_id
    where a.vehicle_request_id = p_request and a.deleted_at is null and p.id = auth.uid() and p.is_active);
$$;
grant execute on function public.is_trip_driver(uuid) to authenticated;
drop policy if exists vehicle_requests_trip_driver on public.vehicle_requests;
create policy vehicle_requests_trip_driver on public.vehicle_requests for select to authenticated
  using (deleted_at is null and company_id = public.my_company_id() and public.has_permission('daily_use.trip_requests', 'view') and public.is_trip_driver(id));
