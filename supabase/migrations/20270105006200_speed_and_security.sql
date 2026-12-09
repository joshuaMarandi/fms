-- Speed and security.
-- (1) The access checks of every list run once per query, not once per row. The checks (my company,
--     my permissions, am I the owner) were functions called for each row: a list of 1,000 records
--     ran them about 1,000 times, each a few lookups. The access rules are rewritten so each lookup
--     runs once per query. Who may see what does not change.
-- (2) A missing index for the "requests waiting for you" check every open page makes each minute.
-- (3) Internal functions can no longer be called directly through the API (only by the database
--     itself): sending notifications or emails, writing the audit log, syncing records. Signed-out
--     visitors may call only what the sign-in and registration pages use.
-- (4) Uploads: at most 25 MB, and only photos, PDF, Word and Excel files.

-- ---------------------------------------------------------------------------
-- (1) Once per query
-- ---------------------------------------------------------------------------
-- The same test as row_access, from values worked out once per query (scope, company, user, driver,
-- department) and the row's own values. Plain SQL without sub-queries, each value used once, so the
-- database writes it into the query itself.
create or replace function public.row_access_fast(
  p_scope public.grant_scope,
  p_my_company uuid,
  p_uid uuid,
  p_my_driver uuid,
  p_my_department text,
  p_company uuid,
  p_created_by uuid,
  p_driver_id uuid default null,
  p_department text default null
) returns boolean language sql immutable as $$
  select p_company is not distinct from p_my_company and case p_scope
    when 'all' then true
    when 'department' then coalesce(p_department = p_my_department, true)
    when 'own' then p_created_by = p_uid or p_driver_id = p_my_driver
    else false
  end;
$$;

-- One access rule made fast: each lookup of the user (company, permissions, owner, driver,
-- department, id) inside "( SELECT ... )", which runs once per query, and row_access(...) as
-- row_access_fast(...) fed from those lookups. Running it again changes nothing.
create or replace function public.fast_policy_expr(p_expr text)
returns text language plpgsql immutable as $$
declare
  e text := p_expr;
  n text;
begin
  if e is null then
    return null;
  end if;
  foreach n in array array['auth\.uid', 'my_company_id', 'is_owner', 'is_admin', 'my_driver_id', 'my_department'] loop
    e := regexp_replace(e, '(?<!SELECT )(?<![\w.])((?:public\.)?' || n || '\(\))', '( SELECT \1 )', 'g');
  end loop;
  e := regexp_replace(e,
    '(?<!SELECT )(?<![\w.])((?:public\.)?(?:has_permission|permission_scope)\(''[^'']*''::text, ''[^'']*''::(?:public\.)?permission_action\))',
    '( SELECT \1 )', 'g');
  e := regexp_replace(e,
    '(?<![\w.])(?:public\.)?row_access\((''[^'']*''::text), (''[^'']*''::(?:public\.)?permission_action), ',
    'public.row_access_fast(( SELECT public.permission_scope(\1, \2) ), ( SELECT public.my_company_id() ), ( SELECT auth.uid() ), ( SELECT public.my_driver_id() ), ( SELECT public.my_department() ), ', 'g');
  return e;
end;
$$;

-- Rewrites the access rules of one table (or of every table) with fast_policy_expr.
create or replace function public.speed_up_policies(p_table text default null)
returns integer language plpgsql as $$
declare
  r record;
  q text;
  c text;
  n integer := 0;
begin
  for r in
    select tablename, policyname, qual, with_check from pg_policies
    where schemaname = 'public' and (p_table is null or tablename = p_table)
  loop
    q := public.fast_policy_expr(r.qual);
    c := public.fast_policy_expr(r.with_check);
    if q is distinct from r.qual or c is distinct from r.with_check then
      execute format('alter policy %I on public.%I', r.policyname, r.tablename)
        || case when q is not null then format(' using (%s)', q) else '' end
        || case when c is not null then format(' with check (%s)', c) else '' end;
      n := n + 1;
    end if;
  end loop;
  return n;
end;
$$;

-- Tables given access rules later get the fast ones too (same as before, then speed_up_policies).
create or replace function public.apply_standard_rls(p_table text, p_resource text)
returns void language plpgsql as $$
declare
  has_driver boolean;
  has_dept boolean;
  has_employee boolean;
  drv text;
  dept text;
  own_check text;
begin
  select exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = p_table and column_name = 'driver_id') into has_driver;
  select exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = p_table and column_name = 'department') into has_dept;
  select exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = p_table and column_name = 'employee_id') into has_employee;
  -- On the drivers table the row itself is the driver.
  drv := case when p_table = 'drivers' then 'id' when has_driver then 'driver_id' else 'null::uuid' end;
  dept := case when has_dept then 'department' else 'null::text' end;
  -- Rows that belong to the user through employee_id (timesheets, leave) are "own" too.
  own_check := case when has_employee then ' or employee_id = auth.uid()' else '' end;

  execute format('alter table public.%I enable row level security', p_table);
  execute format('drop policy if exists %I on public.%I', p_table || '_select', p_table);
  execute format(
    'create policy %I on public.%I for select to authenticated using (
       deleted_at is null and (public.row_access(%L, ''view'', company_id, created_by, %s, %s)%s)
     )', p_table || '_select', p_table, p_resource, drv, dept,
     case when has_employee then format(' or (company_id = public.my_company_id() and public.has_permission(%L, ''view'') and employee_id = auth.uid())', p_resource) else '' end);

  execute format(
    'create policy %I on public.%I for insert to authenticated with check (
       company_id = public.my_company_id()
       and public.has_permission(%L, ''create'')
       and (public.permission_scope(%L, ''create'') <> ''own'' or %s is null or %s = public.my_driver_id()%s)
     )', p_table || '_insert', p_table, p_resource, p_resource, drv, drv, own_check);

  execute format(
    'create policy %I on public.%I for update to authenticated using (
       deleted_at is null and (
         public.row_access(%L, ''edit'', company_id, created_by, %s, %s)
         or public.row_access(%L, ''delete'', company_id, created_by, %s, %s)
         or public.row_access(%L, ''approve'', company_id, created_by, %s, %s)%s
       )
     ) with check (company_id = public.my_company_id())',
     p_table || '_update', p_table, p_resource, drv, dept, p_resource, drv, dept, p_resource, drv, dept,
     case when has_employee then format(' or (company_id = public.my_company_id() and public.has_permission(%L, ''edit'') and employee_id = auth.uid())', p_resource) else '' end);

  execute format('create policy %I on public.%I for delete to authenticated using (public.is_owner())', p_table || '_hard_delete', p_table);

  execute format('create trigger %I before update on public.%I for each row execute function public.guard_soft_delete(%L)',
    p_table || '_soft_delete_guard', p_table, p_resource);

  perform public.speed_up_policies(p_table);
end;
$$;

create or replace function public.apply_child_rls(p_table text, p_resource text, p_parent text, p_fk text)
returns void language plpgsql as $$
declare
  has_driver boolean;
  has_employee boolean;
  drv text;
  emp text;
begin
  select exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = p_parent and column_name = 'driver_id') into has_driver;
  select exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = p_parent and column_name = 'employee_id') into has_employee;
  drv := case when has_driver then 'p.driver_id' else 'null::uuid' end;
  emp := case when has_employee then format(' or (public.has_permission(%L, ''view'') and p.employee_id = auth.uid())', p_resource) else '' end;

  execute format('alter table public.%I enable row level security', p_table);
  execute format(
    'create policy %I on public.%I for select to authenticated using (
       deleted_at is null and exists (
         select 1 from public.%I p where p.id = %I.%I and p.deleted_at is null
           and (public.row_access(%L, ''view'', p.company_id, p.created_by, %s)%s)
       )
     )', p_table || '_select', p_table, p_parent, p_table, p_fk, p_resource, drv, emp);

  execute format(
    'create policy %I on public.%I for insert to authenticated with check (
       company_id = public.my_company_id() and exists (
         select 1 from public.%I p where p.id = %I.%I and p.deleted_at is null
           and (public.row_access(%L, ''edit'', p.company_id, p.created_by, %s)
                or (public.has_permission(%L, ''create'') and p.created_by = auth.uid())%s)
       )
     )', p_table || '_insert', p_table, p_parent, p_table, p_fk, p_resource, drv, p_resource,
     replace(emp, '''view''', '''edit'''));

  execute format(
    'create policy %I on public.%I for update to authenticated using (
       deleted_at is null and exists (
         select 1 from public.%I p where p.id = %I.%I and p.deleted_at is null
           and (public.row_access(%L, ''edit'', p.company_id, p.created_by, %s)
                or public.row_access(%L, ''delete'', p.company_id, p.created_by, %s)
                or public.row_access(%L, ''approve'', p.company_id, p.created_by, %s)%s)
       )
     ) with check (company_id = public.my_company_id())',
     p_table || '_update', p_table, p_parent, p_table, p_fk, p_resource, drv, p_resource, drv, p_resource, drv,
     replace(emp, '''view''', '''edit'''));

  -- Child rows may be removed outright by anyone who can edit the parent (they are form rows, not records).
  execute format(
    'create policy %I on public.%I for delete to authenticated using (
       exists (
         select 1 from public.%I p where p.id = %I.%I
           and (public.row_access(%L, ''edit'', p.company_id, p.created_by, %s)%s)
       )
     )', p_table || '_delete', p_table, p_parent, p_table, p_fk, p_resource, drv, replace(emp, '''view''', '''edit'''));

  perform public.speed_up_policies(p_table);
end;
$$;

-- Every table now.
select public.speed_up_policies();

-- ---------------------------------------------------------------------------
-- (2) Requests waiting for the user (checked every minute by each open page)
-- ---------------------------------------------------------------------------
create index if not exists approval_links_user_open on public.approval_links (user_id) where used_at is null;

-- ---------------------------------------------------------------------------
-- (3) Who may call which function
-- ---------------------------------------------------------------------------
-- Checks that run on save and call internal functions now run with the rights of the database (they
-- still check the user's own permissions, as before).
alter function public.guard_soft_delete() security definer set search_path = public;
alter function public.request_status_guard() security definer set search_path = public;
alter function public.fuel_expenses_defaults() security definer set search_path = public;
alter function public.fuel_issues_defaults() security definer set search_path = public;

-- Signed-in users keep every function they could call; nobody gets them just by being on the
-- internet (PUBLIC) or signed out (anon).
do $$
declare
  f record;
begin
  for f in
    select p.oid::regprocedure as sig
    from pg_proc p
    where p.pronamespace = 'public'::regnamespace
      and p.prokind in ('f', 'p')
      and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
  loop
    if has_function_privilege('authenticated', f.sig, 'execute') then
      execute format('grant execute on function %s to authenticated', f.sig);
    end if;
    execute format('grant execute on function %s to service_role', f.sig);
    execute format('revoke execute on function %s from public, anon', f.sig);
  end loop;
end $$;

-- What the public pages need signed out: the maintenance notice and the price list (its rule asks
-- whether the visitor is the owner, and for their package).
grant execute on function public.maintenance_state() to anon;
grant execute on function public.is_owner() to anon;
grant execute on function public.my_package_id() to anon;

-- Internal: called by the database itself (triggers, other functions, scheduled jobs) or by the
-- server with its own key, never by a user.
do $$
declare
  n text;
  f record;
begin
  foreach n in array array[
    'audit_write', 'notify_approvers', 'notify_user', 'process_due_reminders', 'call_email_function',
    'jmp_notify_monitors', 'vehicle_problem_sync', 'mandatory_training_sync', 'petty_cash_txn_misc_sync',
    'toolbox_topic_refresh', 'staged_advance', 'staged_check', 'staged_sender_approves', 'permission_scope_for',
    'workflow_approvers', 'petty_cash_txn_verifiers', 'incident_step_missing', 'jmp_step_has_file',
    'company_jmp_method', 'request_jmp_method', 'toolbox_plan_text', 'assert_can_manage_role',
    'assert_grant_within_ceiling', 'assert_owner', 'admin_ceiling_covers', 'workflow_current_step',
    'request_row_access', 'company_access_ok', 'package_allows', 'is_developer_user', 'petty_cash_has_doc',
    'package_label', 'fuel_price_on', 'vehicle_engine_type',
    'fast_policy_expr', 'speed_up_policies', 'apply_standard_rls', 'apply_child_rls'
  ] loop
    for f in select p.oid::regprocedure as sig from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = n loop
      execute format('revoke execute on function %s from public, anon, authenticated', f.sig);
      execute format('grant execute on function %s to service_role', f.sig);
    end loop;
  end loop;
end $$;

-- Functions added later: signed-in users and the server only (not signed-out visitors).
alter default privileges revoke execute on functions from public;
alter default privileges in schema public revoke execute on functions from anon;
alter default privileges in schema public grant execute on functions to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- (4) Uploads
-- ---------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from information_schema.columns where table_schema = 'storage' and table_name = 'buckets' and column_name = 'allowed_mime_types') then
    update storage.buckets set
      file_size_limit = 25 * 1024 * 1024,
      allowed_mime_types = array[
        'image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic', 'image/heif',
        'application/pdf',
        'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        -- Some phones send Word and Excel files without a type; they download, never open in the browser.
        'application/octet-stream'
      ]
    where id in ('vehicle-docs', 'driver-docs', 'inspection-scans', 'jmp', 'incident-files', 'forms');
  end if;
end $$;
