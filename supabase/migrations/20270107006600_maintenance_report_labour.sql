-- Fleet data reports, Maintenance: labour and spare parts of preventive maintenance and of corrective
-- repairs each in their own columns (they were added together in one Labour column).

create or replace function public.generate_report(p_type text, p_filters jsonb default '{}'::jsonb)
returns setof json language plpgsql stable security invoker set search_path = public as $$
declare
  d_from date := coalesce((p_filters ->> 'from')::date, (current_date - interval '12 months')::date);
  d_to date := coalesce((p_filters ->> 'to')::date, current_date);
  v_vehicle uuid := nullif(p_filters ->> 'vehicle_id', '')::uuid;
  v_driver uuid := nullif(p_filters ->> 'driver_id', '')::uuid;
  v_resource text;
begin
  v_resource := case p_type
    when 'fuel' then 'expenses.fuel'
    when 'fleet_cost' then 'expenses'
    when 'maintenance' then 'expenses.maintenance'
    when 'repair' then 'expenses.maintenance'
    when 'tyres' then 'expenses.tyres'
    when 'car_wash' then 'expenses.washing'
    when 'compliance' then 'fleet'
    when 'training' then 'expenses.trainings'
    when 'leave' then 'expenses.leave'
    when 'timesheet' then 'expenses.timesheet'
    when 'incidents' then 'expenses.safety'
    else null end;
  if v_resource is null then
    raise exception 'Unknown report type %', p_type using errcode = '22023';
  end if;
  if not public.has_permission(v_resource, 'view') then
    raise exception 'No access to this report' using errcode = '42501', hint = 'permission_denied';
  end if;

  if p_type in ('fuel', 'fleet_cost', 'tyres', 'car_wash') then
    return query
      select case p_type
        when 'fuel' then json_build_object(
          'month', m.month, 'vehicle', m.registration,
          'km_start', m.km_start, 'km_end', m.km_end, 'km_run', m.km_end - m.km_start, 'odometer_km', m.km_end,
          'fuel_records', m.fuel_records, 'fuel_litres', m.fuel_litres, 'fuel_tzs', m.fuel_tzs,
          'km_per_l', case when m.fuel_litres > 0 then round((m.km_end - m.km_start) / m.fuel_litres, 2) end,
          'litres_per_100_km', case when m.km_end - m.km_start > 0 then round(m.fuel_litres / (m.km_end - m.km_start) * 100, 2) end,
          'fuel_cost_per_km', case when m.km_end - m.km_start > 0 then round(m.fuel_tzs / (m.km_end - m.km_start), 2) end)
        when 'tyres' then json_build_object(
          'month', m.month, 'vehicle', m.registration,
          'km_start', m.km_start, 'km_end', m.km_end, 'km_run', m.km_end - m.km_start, 'odometer_km', m.km_end,
          'tyre_requests', m.tyre_requests, 'tyres', m.tyres, 'tyres_tzs', m.tyres_tzs,
          'cost_per_km', case when m.km_end - m.km_start > 0 then round(m.tyres_tzs / (m.km_end - m.km_start), 2) end)
        when 'car_wash' then json_build_object(
          'month', m.month, 'vehicle', m.registration,
          'km_start', m.km_start, 'km_end', m.km_end, 'km_run', m.km_end - m.km_start, 'odometer_km', m.km_end,
          'washes', m.washes, 'car_wash_tzs', m.car_wash_tzs,
          'cost_per_km', case when m.km_end - m.km_start > 0 then round(m.car_wash_tzs / (m.km_end - m.km_start), 2) end)
        else json_build_object(
          'month', m.month, 'vehicle', m.registration,
          'km_start', m.km_start, 'km_end', m.km_end, 'km_run', m.km_end - m.km_start, 'odometer_km', m.km_end,
          'fuel_litres', m.fuel_litres, 'fuel_tzs', m.fuel_tzs, 'maintenance_tzs', m.maintenance_tzs, 'repair_tzs', m.repair_tzs,
          'misc_tzs', m.misc_tzs, 'tyres_tzs', m.tyres_tzs, 'car_wash_tzs', m.car_wash_tzs,
          'total_tzs', m.fuel_tzs + m.maintenance_tzs + m.repair_tzs + m.misc_tzs + m.tyres_tzs + m.car_wash_tzs,
          'fuel_cost_per_km', case when m.km_end - m.km_start > 0 then round(m.fuel_tzs / (m.km_end - m.km_start), 2) end,
          'litres_per_100_km', case when m.km_end - m.km_start > 0 then round(m.fuel_litres / (m.km_end - m.km_start) * 100, 2) end,
          'cost_per_km', case when m.km_end - m.km_start > 0 then round((m.fuel_tzs + m.maintenance_tzs + m.repair_tzs + m.misc_tzs + m.tyres_tzs + m.car_wash_tzs) / (m.km_end - m.km_start), 2) end)
        end
      from public.fleet_month_costs(d_from, d_to, v_vehicle) m
      where case p_type
        when 'fuel' then m.fuel_records > 0
        when 'tyres' then m.tyre_requests > 0
        when 'car_wash' then m.washes > 0
        else m.fuel_records + m.job_cards + m.tyre_requests + m.washes > 0 or m.misc_tzs > 0 or m.km_end > m.km_start
        end
      order by m.month desc, m.registration;
  elsif p_type = 'maintenance' then
    -- Job cards: labour + spare parts = the total of each kind; both kinds together = the total cost.
    return query
      select json_build_object(
        'month', c.month, 'vehicle', v.registration,
        'km_start', k.km_start, 'km_end', k.km_end, 'km_run', k.km_end - k.km_start, 'odometer_km', k.km_end,
        'job_cards', c.job_cards,
        'pm_labour_tzs', c.pm_labour, 'pm_parts_tzs', c.pm_parts, 'maintenance_tzs', c.pm_labour + c.pm_parts,
        'cr_labour_tzs', c.cr_labour, 'cr_parts_tzs', c.cr_parts, 'repair_tzs', c.cr_labour + c.cr_parts,
        'total_tzs', c.pm_labour + c.pm_parts + c.cr_labour + c.cr_parts,
        'cost_per_km', case when k.km_end - k.km_start > 0 then round((c.pm_labour + c.pm_parts + c.cr_labour + c.cr_parts) / (k.km_end - k.km_start), 2) end)
      from (
        select mc.vehicle_id, date_trunc('month', mc.cost_date)::date as month, count(*) as job_cards,
               coalesce(sum(mc.cost_tzs) filter (where mc.work_type = 'maintenance'), 0) as pm_labour,
               coalesce(sum(mc.parts_cost_tzs) filter (where mc.work_type = 'maintenance'), 0) as pm_parts,
               coalesce(sum(mc.cost_tzs) filter (where mc.work_type = 'repairs'), 0) as cr_labour,
               coalesce(sum(mc.parts_cost_tzs) filter (where mc.work_type = 'repairs'), 0) as cr_parts
        from public.maintenance_costs mc
        where mc.deleted_at is null and mc.cost_date between d_from and d_to
          and (v_vehicle is null or mc.vehicle_id = v_vehicle)
        group by 1, 2
      ) c
      join public.vehicles v on v.id = c.vehicle_id
      left join public.fleet_month_km(d_from, d_to, v_vehicle) k on k.vehicle_id = c.vehicle_id and k.month = c.month
      order by c.month desc, v.registration;
  elsif p_type = 'repair' then
    -- Repair job cards only: their labour and spare parts, next to the vehicle's kilometres of the month.
    return query
      select json_build_object(
        'month', c.month, 'vehicle', v.registration,
        'km_start', k.km_start, 'km_end', k.km_end, 'km_run', k.km_end - k.km_start, 'odometer_km', k.km_end,
        'job_cards', c.job_cards, 'labour_tzs', c.labour, 'spare_parts_tzs', c.parts, 'total_tzs', c.total,
        'cost_per_km', case when k.km_end - k.km_start > 0 then round(c.total / (k.km_end - k.km_start), 2) end)
      from (
        select mc.vehicle_id, date_trunc('month', mc.cost_date)::date as month, count(*) as job_cards,
               sum(coalesce(mc.cost_tzs, 0)) as labour, sum(coalesce(mc.parts_cost_tzs, 0)) as parts, sum(coalesce(mc.total_cost_tzs, 0)) as total
        from public.maintenance_costs mc
        where mc.deleted_at is null and mc.work_type = 'repairs' and mc.cost_date between d_from and d_to
          and (v_vehicle is null or mc.vehicle_id = v_vehicle)
        group by 1, 2
      ) c
      join public.vehicles v on v.id = c.vehicle_id
      left join public.fleet_month_km(d_from, d_to, v_vehicle) k on k.vehicle_id = c.vehicle_id and k.month = c.month
      order by c.month desc, v.registration;
  elsif p_type = 'compliance' then
    return query
      select json_build_object('type', r.reminder_type, 'title', r.title, 'due_date', r.due_date, 'due_km', r.due_km,
        'vehicle', v.registration, 'driver', d.full_name,
        'state', case when r.due_date is null then 'valid' when r.due_date < current_date then 'overdue'
                      when r.due_date <= current_date + 30 then 'due_soon' else 'valid' end)
      from public.reminders r left join public.vehicles v on v.id = r.vehicle_id left join public.drivers d on d.id = r.driver_id
      where r.deleted_at is null and r.status <> 'done' and (v_vehicle is null or r.vehicle_id = v_vehicle) and (v_driver is null or r.driver_id = v_driver)
      order by r.due_date nulls last;
  elsif p_type = 'training' then
    return query
      select json_build_object('driver', d.full_name, 'courses', t.courses, 'date_completed', t.date_completed, 'trainer', t.trainer,
        'cost_tzs', t.cost_tzs, 'refresher_date', t.refresher_date)
      from public.mandatory_trainings t join public.drivers d on d.id = t.driver_id
      where t.deleted_at is null and (v_driver is null or t.driver_id = v_driver)
        and (t.date_completed is null or t.date_completed between d_from and d_to)
      order by t.date_completed desc nulls last;
  elsif p_type = 'leave' then
    return query
      select json_build_object('employee', coalesce(d.full_name, p.full_name), 'category', c.name, 'from', l.date_from, 'to', l.date_to,
        'days', l.total_days, 'status', l.status)
      from public.leave_requests l left join public.drivers d on d.id = l.driver_id left join public.profiles p on p.id = l.employee_id
      left join public.leave_categories c on c.id = l.category_id
      where l.deleted_at is null and l.date_from between d_from and d_to and (v_driver is null or l.driver_id = v_driver)
      order by l.date_from desc;
  elsif p_type = 'timesheet' then
    return query
      select json_build_object('employee', t.employee_name, 'month', t.period_month, 'normal_hours', t.total_normal_hours,
        'overtime_hours', t.total_overtime_hours, 'status', t.status)
      from public.timesheets t
      where t.deleted_at is null and t.period_month between date_trunc('month', d_from)::date and d_to and (v_driver is null or t.driver_id = v_driver)
      order by t.period_month desc, t.employee_name;
  elsif p_type = 'incidents' then
    return query
      select json_build_object('occurred_at', i.occurred_at, 'region', i.region, 'district', i.district, 'road', i.road_name,
        'driver', i.driver_name, 'injuries', i.injuries_count, 'fatalities', i.fatalities_count, 'status', i.status,
        'closed_at', i.closed_at, 'days_to_close', case when i.closed_at is not null then greatest(i.closed_at::date - i.occurred_at::date, 0) end,
        'description', i.description)
      from public.incidents i
      where i.deleted_at is null and i.occurred_at::date between d_from and d_to and (v_driver is null or i.driver_id = v_driver)
      order by i.occurred_at desc;
  end if;
end;
$$;

revoke execute on function public.generate_report(text, jsonb) from public, anon;
grant execute on function public.generate_report(text, jsonb) to authenticated, service_role;
