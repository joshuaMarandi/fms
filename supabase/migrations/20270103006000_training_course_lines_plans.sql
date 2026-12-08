-- Mandatory trainings, one line per course.
-- (1) A training record has a line for each course done, each with its own trainer, date completed and
--     refresher date (from the course's validity, or typed). The record keeps the courses, the latest
--     date, the trainers and the soonest refresher as before, for the lists, reminders and exports.
--     Records made before get a line per course from what they hold.
-- (2) Training plans: the trainings planned for a driver (course and planned date, no document). The
--     training matrix shows them; a plan counts as done once the driver has a record of that course
--     on or after the plan was made.

-- ---------------------------------------------------------------------------
-- (1) Course lines
-- ---------------------------------------------------------------------------
create table if not exists public.mandatory_training_courses (
  id uuid primary key default gen_random_uuid(),
  line_no bigint generated always as identity,
  company_id uuid not null references public.companies(id),
  training_id uuid not null references public.mandatory_trainings(id) on delete cascade,
  course text not null check (course in ('hse_induction', 'defensive_driving', 'journey_fatigue', 'pretrip_ivms', 'off_road',
    'passenger_rollover', 'load_securement', 'dangerous_goods', 'loading_fire', 'first_aid')),
  trainer text,
  date_completed date,
  refresher_date date
);

create table if not exists public.training_plans (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id),
  driver_id uuid not null references public.drivers(id) on delete cascade,
  course text not null check (course in ('hse_induction', 'defensive_driving', 'journey_fatigue', 'pretrip_ivms', 'off_road',
    'passenger_rollover', 'load_securement', 'dangerous_goods', 'loading_fire', 'first_aid')),
  planned_date date not null,
  notes text
);

do $$
declare
  t text;
begin
  foreach t in array array['mandatory_training_courses', 'training_plans'] loop
    if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = t and column_name = 'created_at') then
      execute format('alter table public.%I
        add column created_at timestamptz not null default now(),
        add column created_by uuid,
        add column updated_at timestamptz not null default now(),
        add column updated_by uuid,
        add column deleted_at timestamptz', t);
      execute format('create index %I on public.%I (%I) where deleted_at is null', t || '_parent_idx', t,
        case t when 'mandatory_training_courses' then 'training_id' else 'driver_id' end);
      execute format('create trigger %I before insert or update on public.%I for each row execute function public.set_audit_fields()', t || '_audit', t);
      execute format('grant all on public.%I to authenticated, service_role', t);
    end if;
  end loop;
end $$;

insert into public.table_resources (table_name, resource_key, parent_table, parent_fk, is_request) values
  ('mandatory_training_courses', 'expenses.trainings.mandatory', 'mandatory_trainings', 'training_id', false),
  ('training_plans', 'expenses.trainings.mandatory', null, null, false)
on conflict (table_name) do update set resource_key = excluded.resource_key, parent_table = excluded.parent_table, parent_fk = excluded.parent_fk, is_request = excluded.is_request;

select public.apply_standard_rls('mandatory_training_courses', 'expenses.trainings.mandatory');
select public.apply_standard_rls('training_plans', 'expenses.trainings.mandatory');

-- A line: the company of its record; the refresher from the course's validity unless typed.
create or replace function public.mandatory_training_courses_fill()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_months integer := public.training_validity_months(new.course);
  v_auto_old date;
begin
  if new.company_id is null then
    select company_id into new.company_id from public.mandatory_trainings where id = new.training_id;
  end if;
  new.trainer := nullif(trim(coalesce(new.trainer, '')), '');
  if tg_op = 'UPDATE' then
    v_auto_old := case when old.date_completed is not null and public.training_validity_months(old.course) is not null
      then (old.date_completed + make_interval(months => public.training_validity_months(old.course)))::date end;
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
drop trigger if exists mandatory_training_courses_fill on public.mandatory_training_courses;
create trigger mandatory_training_courses_fill before insert or update on public.mandatory_training_courses
  for each row execute function public.mandatory_training_courses_fill();

-- The record's summary from its lines.
create or replace function public.mandatory_training_sync(p_training uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  update public.mandatory_trainings m set
    courses = coalesce((select array_agg(distinct l.course) from public.mandatory_training_courses l where l.training_id = m.id and l.deleted_at is null), '{}'),
    date_completed = (select max(l.date_completed) from public.mandatory_training_courses l where l.training_id = m.id and l.deleted_at is null),
    trainer = (select string_agg(distinct l.trainer, ', ') from public.mandatory_training_courses l where l.training_id = m.id and l.deleted_at is null),
    refresher_date = (select min(l.refresher_date) from public.mandatory_training_courses l where l.training_id = m.id and l.deleted_at is null),
    no_expiry = not exists (select 1 from public.mandatory_training_courses l where l.training_id = m.id and l.deleted_at is null and l.refresher_date is not null)
  where m.id = p_training;
end;
$$;

create or replace function public.mandatory_training_courses_sync()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform public.mandatory_training_sync(coalesce(new.training_id, old.training_id));
  if tg_op = 'UPDATE' and new.training_id is distinct from old.training_id then
    perform public.mandatory_training_sync(old.training_id);
  end if;
  return null;
end;
$$;
drop trigger if exists mandatory_training_courses_sync on public.mandatory_training_courses;
create trigger mandatory_training_courses_sync after insert or update or delete on public.mandatory_training_courses
  for each row execute function public.mandatory_training_courses_sync();

-- The record's own refresher rule only for a record without lines.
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
  select min(public.training_validity_months(c)) into v_months from unnest(coalesce(new.courses, '{}')) c;
  new.refresher_date := case when new.date_completed is not null and v_months is not null
    then (new.date_completed + make_interval(months => v_months))::date end;
  new.no_expiry := v_months is null;
  return new;
end;
$$;

-- Records so far: a line per course, with the record's trainer and date. One course keeps the
-- record's refresher date (it may have been typed); with several, each gets its own.
insert into public.mandatory_training_courses (company_id, training_id, course, trainer, date_completed, refresher_date, created_at, created_by)
select m.company_id, m.id, c, m.trainer, m.date_completed,
       case when cardinality(m.courses) = 1 then m.refresher_date end,
       m.created_at, m.created_by
from public.mandatory_trainings m
cross join lateral unnest(m.courses) c
where m.deleted_at is null
  and c in ('hse_induction', 'defensive_driving', 'journey_fatigue', 'pretrip_ivms', 'off_road',
            'passenger_rollover', 'load_securement', 'dangerous_goods', 'loading_fire', 'first_aid')
  and not exists (select 1 from public.mandatory_training_courses l where l.training_id = m.id);

-- ---------------------------------------------------------------------------
-- (2) Plans
-- ---------------------------------------------------------------------------
create or replace function public.training_plans_fill()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.company_id is null then
    select company_id into new.company_id from public.drivers where id = new.driver_id;
  end if;
  new.notes := nullif(trim(coalesce(new.notes, '')), '');
  return new;
end;
$$;
drop trigger if exists training_plans_fill on public.training_plans;
create trigger training_plans_fill before insert or update on public.training_plans
  for each row execute function public.training_plans_fill();
