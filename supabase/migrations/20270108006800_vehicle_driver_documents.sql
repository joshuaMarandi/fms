-- Other documents of a vehicle or a driver (Add document).
-- Besides the papers the app already knows (registration, insurance, licence, ...), a vehicle and a
-- driver can now have any document added with its name, number, issue date and expiry date, and the
-- file. A document that runs out gets a reminder like the others; renewing it adds the new issue and
-- the earlier one stays in its history (without a reminder). Re-runnable.

create table if not exists public.vehicle_documents (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id),
  vehicle_id uuid not null references public.vehicles(id) on delete cascade,
  name text not null,
  document_number text,
  issue_date date,
  expiry_date date,
  notes text,
  -- Set when the document is renewed (a newer issue of the same name exists).
  renewed_at timestamptz
);

create table if not exists public.driver_documents (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id),
  driver_id uuid not null references public.drivers(id) on delete cascade,
  name text not null,
  document_number text,
  issue_date date,
  expiry_date date,
  notes text,
  renewed_at timestamptz
);

do $$
declare
  t text;
begin
  foreach t in array array['vehicle_documents', 'driver_documents'] loop
    if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = t and column_name = 'created_at') then
      execute format('alter table public.%I
        add column created_at timestamptz not null default now(),
        add column created_by uuid,
        add column updated_at timestamptz not null default now(),
        add column updated_by uuid,
        add column deleted_at timestamptz', t);
      execute format('create index %I on public.%I (%I) where deleted_at is null', t || '_owner_idx', t,
        case t when 'vehicle_documents' then 'vehicle_id' else 'driver_id' end);
      execute format('create trigger %I before insert or update on public.%I for each row execute function public.set_audit_fields()', t || '_audit', t);
      execute format('grant all on public.%I to authenticated, service_role', t);
    end if;
  end loop;
end $$;

insert into public.table_resources (table_name, resource_key, parent_table, parent_fk, is_request) values
  ('vehicle_documents', 'fleet.details', null, null, false),
  ('driver_documents', 'drivers.personal', null, null, false)
on conflict (table_name) do update set resource_key = excluded.resource_key, parent_table = excluded.parent_table, parent_fk = excluded.parent_fk, is_request = excluded.is_request;

-- Policies once (running this file again keeps them).
do $$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'vehicle_documents') then
    perform public.apply_standard_rls('vehicle_documents', 'fleet.details');
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'driver_documents') then
    perform public.apply_standard_rls('driver_documents', 'drivers.personal');
  end if;
end $$;

-- The company of the vehicle or driver; tidy text; a new issue of a document marks the earlier ones renewed.
create or replace function public.owner_documents_fill()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.company_id is null then
    if tg_table_name = 'vehicle_documents' then
      select company_id into new.company_id from public.vehicles where id = (to_jsonb(new) ->> 'vehicle_id')::uuid;
    else
      select company_id into new.company_id from public.drivers where id = (to_jsonb(new) ->> 'driver_id')::uuid;
    end if;
  end if;
  new.name := trim(new.name);
  new.document_number := nullif(trim(coalesce(new.document_number, '')), '');
  new.notes := nullif(trim(coalesce(new.notes, '')), '');
  if new.expiry_date is not null and new.issue_date is not null and new.expiry_date < new.issue_date then
    raise exception 'The expiry date is before the issue date.';
  end if;
  return new;
end;
$$;

create or replace function public.owner_documents_renewed()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.deleted_at is not null then
    return null;
  end if;
  if tg_table_name = 'vehicle_documents' then
    update public.vehicle_documents d set renewed_at = now()
    where d.vehicle_id = (to_jsonb(new) ->> 'vehicle_id')::uuid and lower(d.name) = lower(new.name) and d.id <> new.id
      and d.deleted_at is null and d.renewed_at is null
      and coalesce(d.issue_date, d.created_at::date) <= coalesce(new.issue_date, new.created_at::date);
  else
    update public.driver_documents d set renewed_at = now()
    where d.driver_id = (to_jsonb(new) ->> 'driver_id')::uuid and lower(d.name) = lower(new.name) and d.id <> new.id
      and d.deleted_at is null and d.renewed_at is null
      and coalesce(d.issue_date, d.created_at::date) <= coalesce(new.issue_date, new.created_at::date);
  end if;
  return null;
end;
$$;

-- Its reminder: the expiry date of the current issue, titled with the document's name.
create or replace function public.owner_documents_reminder()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  j jsonb;
  v_vehicle uuid;
  v_driver uuid;
  v_subject text;
  v_resource text := case tg_table_name when 'vehicle_documents' then 'fleet.details' else 'drivers.personal' end;
begin
  if tg_op = 'DELETE' then
    delete from public.reminders where source_table = tg_table_name and source_id = old.id and reminder_type = 'document_expiry';
    return old;
  end if;
  j := to_jsonb(new);
  if new.deleted_at is not null or new.renewed_at is not null or new.expiry_date is null then
    delete from public.reminders where source_table = tg_table_name and source_id = new.id and reminder_type = 'document_expiry';
    return new;
  end if;
  v_vehicle := nullif(j ->> 'vehicle_id', '')::uuid;
  v_driver := nullif(j ->> 'driver_id', '')::uuid;
  if v_vehicle is not null then
    select registration into v_subject from public.vehicles where id = v_vehicle;
  else
    select full_name into v_subject from public.drivers where id = v_driver;
  end if;
  insert into public.reminders (company_id, reminder_type, source_table, source_id, resource_key, vehicle_id, driver_id, title, due_date, status, created_by)
  values (new.company_id, 'document_expiry', tg_table_name, new.id, v_resource, v_vehicle, v_driver,
          new.name || ' expires' || coalesce(': ' || v_subject, ''), new.expiry_date, 'pending', new.created_by)
  on conflict (source_table, source_id, reminder_type) do update set
    due_date = excluded.due_date,
    title = excluded.title,
    vehicle_id = excluded.vehicle_id,
    driver_id = excluded.driver_id,
    deleted_at = null,
    status = case when public.reminders.due_date is distinct from excluded.due_date then 'pending'::public.reminder_status else public.reminders.status end,
    last_notified_at = case when public.reminders.due_date is distinct from excluded.due_date then null else public.reminders.last_notified_at end;
  return new;
end;
$$;

do $$
declare
  t text;
begin
  foreach t in array array['vehicle_documents', 'driver_documents'] loop
    execute format('drop trigger if exists %I on public.%I', t || '_fill', t);
    execute format('create trigger %I before insert or update on public.%I for each row execute function public.owner_documents_fill()', t || '_fill', t);
    execute format('drop trigger if exists %I on public.%I', t || '_renewed', t);
    execute format('create trigger %I after insert on public.%I for each row execute function public.owner_documents_renewed()', t || '_renewed', t);
    execute format('drop trigger if exists %I on public.%I', t || '_reminder', t);
    execute format('create trigger %I after insert or update or delete on public.%I for each row execute function public.owner_documents_reminder()', t || '_reminder', t);
  end loop;
end $$;

-- How early the reminder comes (Settings > Reminders), for every company and new ones.
insert into public.reminder_settings (company_id, reminder_type, lead_days, lead_km)
select c.id, 'document_expiry', 30, 500 from public.companies c
on conflict do nothing;

create or replace function public.companies_document_reminders()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.reminder_settings (company_id, reminder_type, lead_days, lead_km)
  values (new.id, 'document_expiry', 30, 500)
  on conflict do nothing;
  return null;
end;
$$;
drop trigger if exists companies_document_reminders on public.companies;
create trigger companies_document_reminders after insert on public.companies
  for each row execute function public.companies_document_reminders();
