-- Training matrix in Settings.
-- The trainings of the driver training matrix were fixed in the app. Each company now keeps its own
-- list (Settings > Company > Training matrix): the name, short name for the matrix heading, certificate,
-- how often it is done, how many months it stays valid (none: done once) and what each driver
-- category needs of it (M mandatory, A if applicable, O optional, B basic, N not applicable).
-- Every company starts with the ten trainings the app had, with the same names and certificates, so
-- documents already attached still match. Re-runnable.

create table if not exists public.training_course_types (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id),
  code text not null,
  name text not null,
  short_name text,
  certificate text,
  frequency text,
  validity_months integer check (validity_months is null or validity_months > 0),
  need_light_vehicle text not null default 'N' check (need_light_vehicle in ('M', 'A', 'O', 'B', 'N')),
  need_bus text not null default 'N' check (need_bus in ('M', 'A', 'O', 'B', 'N')),
  need_hgv text not null default 'N' check (need_hgv in ('M', 'A', 'O', 'B', 'N')),
  need_tanker text not null default 'N' check (need_tanker in ('M', 'A', 'O', 'B', 'N')),
  sort_order integer not null default 0
);

do $$
begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'training_course_types' and column_name = 'created_at') then
    alter table public.training_course_types
      add column created_at timestamptz not null default now(),
      add column created_by uuid,
      add column updated_at timestamptz not null default now(),
      add column updated_by uuid,
      add column deleted_at timestamptz;
    create trigger training_course_types_audit before insert or update on public.training_course_types
      for each row execute function public.set_audit_fields();
  end if;
end $$;
create unique index if not exists training_course_types_code_uq on public.training_course_types (company_id, code) where deleted_at is null;
grant all on public.training_course_types to authenticated, service_role;

alter table public.training_course_types enable row level security;
drop policy if exists training_course_types_select on public.training_course_types;
create policy training_course_types_select on public.training_course_types for select to authenticated
  using (company_id = public.my_company_id()
    and (public.has_permission('expenses.trainings.mandatory', 'view') or public.has_permission('drivers.personal', 'view') or public.has_permission('drivers.training', 'view') or public.has_permission('settings.company', 'view')));
drop policy if exists training_course_types_write on public.training_course_types;
create policy training_course_types_write on public.training_course_types for all to authenticated
  using (company_id = public.my_company_id() and public.has_permission('settings.company', 'edit'))
  with check (company_id = public.my_company_id() and public.has_permission('settings.company', 'edit'));
select public.speed_up_policies('training_course_types');

-- The ten trainings the app had (Motor Vehicle Crash Categories, Training Matrix).
create or replace function public.training_course_defaults(p_company uuid)
returns void language sql security definer set search_path = public as $$
  insert into public.training_course_types (company_id, code, name, short_name, certificate, frequency, validity_months,
    need_light_vehicle, need_bus, need_hgv, need_tanker, sort_order)
  select p_company, d.* from (values
    ('hse_induction', 'Company HSE & life-saving rules induction', 'HSE induction', 'Induction training certificate', 'Once / project-specific', null::integer, 'M', 'M', 'M', 'M', 1),
    ('defensive_driving', 'Defensive driving (theory + commentary drive)', 'Defensive driving', 'DDT certificate', '1–2 years', 12, 'M', 'M', 'M', 'M', 2),
    ('journey_fatigue', 'Journey & fatigue management', 'Journey & fatigue', 'Journey and fatigue management certificate', '1–2 years', 12, 'M', 'M', 'M', 'M', 3),
    ('pretrip_ivms', 'Pre-trip inspection & IVMS / AFDD briefing', 'Pre-trip & IVMS', 'Pre-trip inspection and IVMS certificate', '1–2 years', 12, 'M', 'M', 'M', 'M', 4),
    ('off_road', 'Off-road / unsealed terrain & recovery', 'Off-road', 'Off-road driving certificate', '1–2 years', 12, 'A', 'A', 'A', 'A', 5),
    ('passenger_rollover', 'Passenger safety & rollover prevention', 'Passenger & rollover', 'Passenger safety and rollover certificate', '2–3 years', 24, 'O', 'M', 'O', 'O', 6),
    ('load_securement', 'Load securement & axle weight management', 'Load securement', 'Load securement certificate', '1–2 years', 12, 'O', 'O', 'M', 'M', 7),
    ('dangerous_goods', 'Dangerous goods (ADR / HazMat) & spill response', 'Dangerous goods', 'Dangerous goods (HazMat) certificate', '2–5 years (local regulation)', 24, 'N', 'N', 'A', 'M', 8),
    ('loading_fire', 'Loading / offloading & fire extinguishing practical', 'Loading & fire', 'Loading and fire extinguishing certificate', '1–2 years', 12, 'B', 'B', 'B', 'M', 9),
    ('first_aid', 'First aid', 'First aid', 'First aid certificate', '2 years', 24, 'O', 'O', 'O', 'O', 10)
  ) as d(code, name, short_name, certificate, frequency, validity_months, need_light_vehicle, need_bus, need_hgv, need_tanker, sort_order)
  where not exists (select 1 from public.training_course_types x where x.company_id = p_company and x.code = d.code and x.deleted_at is null);
$$;

select public.training_course_defaults(c.id) from public.companies c;

-- A new company gets them too.
create or replace function public.companies_training_courses()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform public.training_course_defaults(new.id);
  return null;
end;
$$;
drop trigger if exists companies_training_courses on public.companies;
create trigger companies_training_courses after insert on public.companies
  for each row execute function public.companies_training_courses();

-- Trainings are no longer a fixed list.
alter table public.mandatory_trainings drop constraint if exists mandatory_trainings_courses_check;
alter table public.mandatory_training_courses drop constraint if exists mandatory_training_courses_course_check;
alter table public.training_plans drop constraint if exists training_plans_course_check;

-- Validity from the company's list.
create or replace function public.training_validity_months(p_company uuid, p_course text)
returns integer language sql stable security definer set search_path = public as $$
  select validity_months from public.training_course_types
  where company_id = p_company and code = p_course and deleted_at is null
  limit 1;
$$;

-- A course line points at its training (for its name and certificate).
alter table public.mandatory_training_courses add column if not exists course_type_id uuid references public.training_course_types(id);
alter table public.training_plans add column if not exists course_type_id uuid references public.training_course_types(id);

create or replace function public.mandatory_training_courses_fill()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_months integer;
  v_auto_old date;
begin
  if new.company_id is null then
    select company_id into new.company_id from public.mandatory_trainings where id = new.training_id;
  end if;
  select id, validity_months into new.course_type_id, v_months from public.training_course_types
  where company_id = new.company_id and code = new.course order by deleted_at nulls first limit 1;
  -- A course from Settings > Company > Training courses (a removed one stays on records that had it).
  if new.course_type_id is null or (exists (select 1 from public.training_course_types where id = new.course_type_id and deleted_at is not null)
     and (tg_op = 'INSERT' or new.course is distinct from old.course)) then
    raise exception 'Unknown training course: %', new.course using errcode = '22023';
  end if;
  new.trainer := nullif(trim(coalesce(new.trainer, '')), '');
  if tg_op = 'UPDATE' then
    v_auto_old := case when old.date_completed is not null and public.training_validity_months(old.company_id, old.course) is not null
      then (old.date_completed + make_interval(months => public.training_validity_months(old.company_id, old.course)))::date end;
    -- A refresher worked out before follows a new course or date; a typed one stays.
    if (new.course is distinct from old.course or new.date_completed is distinct from old.date_completed)
       and new.refresher_date is not distinct from old.refresher_date and old.refresher_date is not distinct from v_auto_old then
      new.refresher_date := null;
    end if;
  end if;
  if new.refresher_date is null and new.date_completed is not null and v_months is not null then
    new.refresher_date := (new.date_completed + make_interval(months => v_months))::date;
  end if;
  return new;
end;
$$;

create or replace function public.training_plans_fill()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.company_id is null then
    select company_id into new.company_id from public.drivers where id = new.driver_id;
  end if;
  select id into new.course_type_id from public.training_course_types
  where company_id = new.company_id and code = new.course order by deleted_at nulls first limit 1;
  if new.course_type_id is null or (exists (select 1 from public.training_course_types where id = new.course_type_id and deleted_at is not null)
     and (tg_op = 'INSERT' or new.course is distinct from old.course)) then
    raise exception 'Unknown training course: %', new.course using errcode = '22023';
  end if;
  new.notes := nullif(trim(coalesce(new.notes, '')), '');
  return new;
end;
$$;

create or replace function public.mandatory_trainings_refresher()
returns trigger language plpgsql as $$
declare
  v_months integer;
begin
  if exists (select 1 from public.mandatory_training_courses l where l.training_id = new.id and l.deleted_at is null) then
    return new;
  end if;
  if tg_op = 'UPDATE' and new.courses is not distinct from old.courses and new.date_completed is not distinct from old.date_completed then
    return new;
  end if;
  select min(public.training_validity_months(new.company_id, c)) into v_months from unnest(coalesce(new.courses, '{}')) c;
  new.refresher_date := case when new.date_completed is not null and v_months is not null
    then (new.date_completed + make_interval(months => v_months))::date end;
  new.no_expiry := v_months is null;
  return new;
end;
$$;

-- Lines and plans so far.
update public.mandatory_training_courses l set course_type_id = x.id
from public.training_course_types x
where x.company_id = l.company_id and x.code = l.course and x.deleted_at is null and l.course_type_id is distinct from x.id;
update public.training_plans p set course_type_id = x.id
from public.training_course_types x
where x.company_id = p.company_id and x.code = p.course and x.deleted_at is null and p.course_type_id is distinct from x.id;

-- The one-argument version is no longer used.
drop function if exists public.training_validity_months(text);

-- A certificate renamed in Settings: the certificates already attached take the new name, so they
-- still match their training.
create or replace function public.training_course_types_rename()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_old text := coalesce(old.certificate, old.name || ' certificate');
  v_new text := coalesce(new.certificate, new.name || ' certificate');
begin
  if v_new is distinct from v_old then
    update public.attachments a set label = v_new
    where a.company_id = new.company_id and a.table_name = 'mandatory_trainings' and a.label = v_old
      and exists (select 1 from public.mandatory_training_courses l
                  where l.training_id = a.row_id and l.course = new.code and l.deleted_at is null);
  end if;
  return null;
end;
$$;
drop trigger if exists training_course_types_rename on public.training_course_types;
create trigger training_course_types_rename after update of certificate, name on public.training_course_types
  for each row execute function public.training_course_types_rename();
