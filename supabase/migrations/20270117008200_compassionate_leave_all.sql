-- Compassionate Leave applies to all employees, women included (it was set to male only in 7100).
-- Only the leave type changes: leave already requested or approved is not touched, and the database
-- rule (leave_requests_rules) uses the new setting for requests saved from now on.
-- Re-runnable.

update public.leave_categories
set applies_to = 'all'
where lower(trim(name)) = 'compassionate leave' and applies_to = 'male' and deleted_at is null;

-- New companies start with the five types as the leave policy sets them.
create or replace function public.leave_type_defaults(p_company uuid)
returns void language sql security definer set search_path = public as $$
  insert into public.leave_categories (company_id, name, days_entitled, applies_to, counts_against_balance, is_active, sort_order)
  select p_company, d.name, d.days, d.applies_to, d.counts, true, d.sort_order
  from (values
    ('Sick Leave', 126::numeric, 'all', false, 1),
    ('Annual Leave', 28::numeric, 'all', true, 2),
    ('Maternity Leave', 84::numeric, 'female', false, 3),
    ('Paternity Leave', 3::numeric, 'male', false, 4),
    ('Compassionate Leave', 4::numeric, 'all', false, 5)
  ) as d(name, days, applies_to, counts, sort_order)
  where not exists (select 1 from public.leave_categories x
    where x.company_id = p_company and lower(trim(x.name)) = lower(d.name) and x.deleted_at is null);
$$;
revoke execute on function public.leave_type_defaults(uuid) from public, anon, authenticated;


