-- (1) Post-crash response, four steps in this order: I incident escalation, II vehicle recovery,
--     III incident investigation, IV insurance claim. Mobilization of the response team is no longer a
--     step (steps recorded before stay in the database). The escalation takes the HSE and insurance
--     company emails; saving it emails each address once.
-- (2) Insurance runs one year: the end date is a year after the start (less a day). Mobilization and
--     third-party inspections are renewed a year after the inspection.
-- (3) Each driver has the highest vehicle class they may drive: light vehicle, bus / coach, heavy
--     truck or fuel / HazMat tanker. It sets the driver's training matrix column.

-- ---------------------------------------------------------------------------
-- (1)
-- ---------------------------------------------------------------------------
create or replace function public.incident_step_order(p_step text)
returns int language sql immutable as $$
  select case p_step when 'escalation' then 1 when 'vehicle_recovery' then 2 when 'investigation' then 3
    when 'insurance_recovery' then 4 end;
$$;

create or replace function public.incident_step_name(p_step text)
returns text language sql immutable as $$
  select case p_step when 'escalation' then 'I. Incident escalation' when 'vehicle_recovery' then 'II. Vehicle recovery'
    when 'investigation' then 'III. Incident investigation' when 'insurance_recovery' then 'IV. Insurance claim'
    when 'mobilization' then 'Mobilization of response team (no longer used)' end;
$$;

create or replace function public.incident_step_open(p_incident uuid, p_step text)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_company uuid := public.incident_step_check_access(p_incident);
  v_order int := public.incident_step_order(p_step);
  v_prev text;
  v_id uuid;
begin
  if v_order is null then raise exception 'Unknown step' using errcode = '22023'; end if;
  select id into v_id from public.incident_response_steps where incident_id = p_incident and step = p_step and deleted_at is null;
  if v_id is not null then return v_id; end if;
  if v_order > 1 then
    v_prev := (array['escalation', 'vehicle_recovery', 'investigation'])[v_order - 1];
    if not exists (select 1 from public.incident_response_steps where incident_id = p_incident and step = v_prev and status = 'closed' and deleted_at is null) then
      raise exception 'Close % first', public.incident_step_name(v_prev) using errcode = '23514', hint = 'previous_open';
    end if;
  end if;
  insert into public.incident_response_steps (company_id, incident_id, step) values (v_company, p_incident, p_step) returning id into v_id;
  return v_id;
end;
$$;

-- Saving the escalation emails the HSE and insurance company addresses (each once). The addresses
-- already emailed are kept in details.notified.
create or replace function public.incident_step_save(p_id uuid, p_details jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  s public.incident_response_steps;
  i record;
  v_details jsonb := coalesce(p_details, '{}'::jsonb);
  v_notified jsonb;
  v_sent text[] := '{}';
  v_company_name text;
  v_summary text;
  v_rows jsonb;
  e record;
begin
  select * into s from public.incident_response_steps where id = p_id and deleted_at is null for update;
  if s.id is null then raise exception 'Step not found' using errcode = 'P0002', hint = 'not_found'; end if;
  perform public.incident_step_check_access(s.incident_id);
  if s.status = 'closed' then raise exception 'This step is closed. Reopen it to change it.' using errcode = '23514', hint = 'step_closed'; end if;
  if s.step = 'insurance_recovery' and coalesce(v_details ->> 'repair_status', '') = 'completed'
     and not public.petty_cash_has_doc('incident_response_steps', s.id, 'Release authorization letter') then
    raise exception 'Upload the release authorization letter before marking the repair completed' using errcode = '23514', hint = 'release_letter';
  end if;

  -- The addresses already emailed are the server's, not the form's.
  v_notified := coalesce(s.details -> 'notified', '[]'::jsonb);
  v_details := v_details - 'notified';

  if s.step = 'escalation' then
    select x.*, v.registration into i
    from public.incidents x left join lateral (
      select string_agg(coalesce(iv.registration, ''), ', ') as registration from public.incident_vehicles iv where iv.incident_id = x.id and iv.deleted_at is null) v on true
    where x.id = s.incident_id;
    select name into v_company_name from public.companies where id = s.company_id;
    v_summary := case when i.incident_type = 'near_miss' then 'Near miss' else 'Road crash' end
      || ' on ' || to_char(i.occurred_at at time zone 'Africa/Dar_es_Salaam', 'DD Mon YYYY HH24:MI')
      || coalesce(' at ' || nullif(concat_ws(', ', nullif(i.road_name, ''), nullif(i.district, ''), nullif(i.region, '')), ''), '');
    v_rows := jsonb_build_array(
      jsonb_build_object('label', 'Date and time', 'value', to_char(i.occurred_at at time zone 'Africa/Dar_es_Salaam', 'DD Mon YYYY HH24:MI')),
      jsonb_build_object('label', 'Location', 'value', concat_ws(', ', nullif(i.road_name, ''), nullif(i.village_street, ''), nullif(i.district, ''), nullif(i.region, ''))),
      jsonb_build_object('label', 'Vehicles', 'value', coalesce(i.registration, '')),
      jsonb_build_object('label', 'Driver', 'value', coalesce(i.driver_name, '')),
      jsonb_build_object('label', 'Crash category', 'value', coalesce(i.crash_category, '')),
      jsonb_build_object('label', 'Injuries', 'value', coalesce(i.injuries_count, 0)::text),
      jsonb_build_object('label', 'Fatalities', 'value', coalesce(i.fatalities_count, 0)::text),
      jsonb_build_object('label', 'What happened', 'value', coalesce(i.description, '')));
    for e in
      select lower(trim(v_details ->> k)) as email, case k when 'hse_email' then 'HSE' else 'Insurance company' end as who
      from unnest(array['hse_email', 'insurance_email']) k
    loop
      if e.email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' and not (v_notified ? e.email) then
        insert into public.message_outbox (company_id, user_id, channel, recipient, template, data)
        values (s.company_id, null, 'email', e.email, 'incident_escalation', jsonb_build_object(
          'record_table', 'incidents',
          'record_id', s.incident_id,
          'name', e.who,
          'company', coalesce(v_company_name, ''),
          'summary', v_summary,
          'reported_by', coalesce((select full_name from public.profiles where id = auth.uid()), ''),
          'details', v_rows));
        v_notified := v_notified || to_jsonb(e.email);
        v_sent := v_sent || e.email;
      end if;
    end loop;
  end if;

  update public.incident_response_steps set details = v_details || jsonb_build_object('notified', v_notified) where id = p_id;
  return jsonb_build_object('missing', to_jsonb(public.incident_step_missing(p_id)), 'emailed', to_jsonb(v_sent));
end;
$$;

-- What a step needs before closing: the escalation needs the HSE email; no mobilization step.
create or replace function public.incident_step_missing(p_id uuid)
returns text[] language plpgsql stable security definer set search_path = public as $$
declare
  s public.incident_response_steps;
  d jsonb;
  m text[] := '{}';
  has text := 'incident_response_steps';
  blank text;
begin
  select * into s from public.incident_response_steps where id = p_id;
  d := coalesce(s.details, '{}'::jsonb);
  if s.step = 'escalation' then
    if not (coalesce((d ->> 'internal_reported')::boolean, false) or coalesce((d ->> 'police_reported')::boolean, false) or coalesce((d ->> 'insurance_reported')::boolean, false)) then
      m := array_append(m, 'Who the incident was reported to');
    end if;
    foreach blank in array array['internal', 'police', 'insurance'] loop
      if coalesce((d ->> (blank || '_reported'))::boolean, false) and (coalesce(trim(d ->> (blank || '_name')), '') = '' or coalesce(trim(d ->> (blank || '_phone')), '') = '') then
        m := array_append(m, ('Name and phone of the person told (' || case blank when 'internal' then 'internal' when 'police' then 'police or local authority' else 'insurance company' end || ')'));
      end if;
    end loop;
    if coalesce(trim(d ->> 'hse_email'), '') !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then m := array_append(m, 'HSE email'); end if;
    if coalesce((d ->> 'insurance_reported')::boolean, false) and coalesce(trim(d ->> 'insurance_email'), '') !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
      m := array_append(m, 'Insurance company email');
    end if;
  elsif s.step = 'investigation' then
    if not (coalesce((d ->> 'internal_done')::boolean, false) or coalesce((d ->> 'external_done')::boolean, false)) then m := array_append(m, 'The internal or external investigation'); end if;
    if coalesce((d ->> 'internal_done')::boolean, false) then
      if coalesce(trim(d ->> 'internal_investigator'), '') = '' then m := array_append(m, 'Internal investigator'); end if;
      if not public.petty_cash_has_doc(has, s.id, 'Internal investigation report') then m := array_append(m, 'Internal investigation report'); end if;
    end if;
    if coalesce((d ->> 'external_done')::boolean, false) then
      if coalesce(trim(d ->> 'police_investigator'), '') = '' or coalesce(trim(d ->> 'police_rank'), '') = '' then m := array_append(m, 'Police investigator name and rank'); end if;
      if not public.petty_cash_has_doc(has, s.id, 'Particulars of accident') then m := array_append(m, 'Particulars of accident'); end if;
      if not public.petty_cash_has_doc(has, s.id, 'Inspection report') then m := array_append(m, 'Inspection report'); end if;
    end if;
  elsif s.step = 'vehicle_recovery' then
    if coalesce(trim(d ->> 'company'), '') = '' or coalesce(trim(d ->> 'phone'), '') = '' then m := array_append(m, 'Recovery company name and phone'); end if;
    if coalesce(trim(d ->> 'from_place'), '') = '' or coalesce(trim(d ->> 'to_place'), '') = '' then m := array_append(m, 'From and to'); end if;
  elsif s.step = 'insurance_recovery' then
    if coalesce(trim(d ->> 'garage_name'), '') = '' then m := array_append(m, 'Selected garage'); end if;
    if not public.petty_cash_has_doc(has, s.id, 'Repair estimate') then m := array_append(m, 'Repair estimate'); end if;
    if coalesce((d ->> 'authorization_issued')::boolean, false) and not public.petty_cash_has_doc(has, s.id, 'Repair authorization letter') then m := array_append(m, 'Repair authorization letter'); end if;
    if coalesce(d ->> 'repair_status', '') <> 'completed' then m := array_append(m, 'Vehicle repair completed'); end if;
    if coalesce(d ->> 'insurance_status', '') not in ('recovered', 'declined') then m := array_append(m, 'Insurance claim recovered or declined'); end if;
  end if;
  return m;
end;
$$;

-- ---------------------------------------------------------------------------
-- (2) One year
-- ---------------------------------------------------------------------------
create or replace function public.vehicle_insurance_one_year()
returns trigger language plpgsql as $$
begin
  if new.start_date is not null and (tg_op = 'INSERT' or new.start_date is distinct from old.start_date or new.end_date is null) then
    new.end_date := (new.start_date + interval '1 year' - interval '1 day')::date;
  end if;
  return new;
end;
$$;
drop trigger if exists vehicle_insurance_one_year on public.vehicle_insurance;
create trigger vehicle_insurance_one_year before insert or update on public.vehicle_insurance
  for each row execute function public.vehicle_insurance_one_year();

create or replace function public.inspection_renewal_one_year()
returns trigger language plpgsql as $$
begin
  if new.inspection_date is not null and (tg_op = 'INSERT' or new.inspection_date is distinct from old.inspection_date or new.renewal_date is null) then
    new.renewal_date := (new.inspection_date + interval '1 year')::date;
  end if;
  return new;
end;
$$;
drop trigger if exists third_party_inspections_one_year on public.third_party_inspections;
create trigger third_party_inspections_one_year before insert or update on public.third_party_inspections
  for each row execute function public.inspection_renewal_one_year();
drop trigger if exists vehicle_inspections_one_year on public.vehicle_inspections;
create trigger vehicle_inspections_one_year before insert or update on public.vehicle_inspections
  for each row execute function public.inspection_renewal_one_year();

-- ---------------------------------------------------------------------------
-- (3) Highest vehicle class
-- ---------------------------------------------------------------------------
alter table public.drivers add column if not exists vehicle_class text;
alter table public.drivers drop constraint if exists drivers_vehicle_class_check;
alter table public.drivers add constraint drivers_vehicle_class_check check (vehicle_class is null or vehicle_class in ('light_vehicle', 'bus', 'hgv', 'tanker'));

-- From the categories ticked so far: the highest (4WD counts as light vehicle).
update public.drivers set vehicle_class = case
    when 'tanker' = any (driver_categories) then 'tanker'
    when 'hgv' = any (driver_categories) then 'hgv'
    when 'bus' = any (driver_categories) then 'bus'
    when 'light_vehicle' = any (driver_categories) or 'four_wd' = any (driver_categories) then 'light_vehicle' end
where vehicle_class is null and cardinality(driver_categories) > 0;

-- The training matrix reads the categories: the class is the driver's category.
create or replace function public.drivers_vehicle_class()
returns trigger language plpgsql as $$
begin
  new.driver_categories := case when new.vehicle_class is null then '{}'::text[] else array[new.vehicle_class] end;
  return new;
end;
$$;
drop trigger if exists drivers_vehicle_class on public.drivers;
create trigger drivers_vehicle_class before insert or update on public.drivers
  for each row execute function public.drivers_vehicle_class();
update public.drivers set vehicle_class = vehicle_class where vehicle_class is not null or cardinality(driver_categories) > 0;
