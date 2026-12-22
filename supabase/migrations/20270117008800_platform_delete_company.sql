-- System owner: delete a company for good, with all its records and its users.
-- Returns the ids of the company's users, so the app can remove their login accounts
-- (auth users) with the Auth admin API afterwards. Their profiles are deleted here.

create or replace function public.platform_delete_company(p_company uuid)
returns uuid[]
language plpgsql
security definer
set search_path = public
as $$
declare
  v_users uuid[];
  v_tables text[];
  v_left text[];
  v_t text;
  v_pass integer := 0;
  v_progress boolean;
  v_err text;
begin
  if not public.is_owner() then
    raise exception 'Only the system owner can delete a company' using errcode = '42501';
  end if;
  if not exists (select 1 from public.companies where id = p_company) then
    raise exception 'Company not found' using errcode = 'P0002';
  end if;
  -- System owner accounts are never deleted: one that entered this company goes back to the platform.
  update public.profiles p set company_id = null
  where p.company_id = p_company
    and exists (select 1 from public.user_roles ur join public.roles r on r.id = ur.role_id where ur.user_id = p.id and r.is_owner);

  -- Let linked petty cash expenses go too (the guard's own bypass switch, this transaction only).
  perform set_config('fms.petty_cash_sync', 'on', true);

  select coalesce(array_agg(id), '{}') into v_users from public.profiles where company_id = p_company;

  -- Every company table except profiles (done last, after the records that point at them).
  select coalesce(array_agg(c.table_name::text order by c.table_name), '{}') into v_tables
  from information_schema.columns c
  join pg_tables t on t.schemaname = 'public' and t.tablename = c.table_name
  where c.table_schema = 'public' and c.column_name = 'company_id'
    and c.table_name not in ('profiles', 'companies');

  -- Tables point at each other, so delete in passes: a table whose delete is refused
  -- (a record elsewhere still points at it) is tried again on the next pass.
  v_left := v_tables;
  loop
    v_pass := v_pass + 1;
    v_progress := false;
    foreach v_t in array v_left loop
      begin
        execute format('delete from public.%I where company_id = $1', v_t) using p_company;
        v_left := array_remove(v_left, v_t);
        v_progress := true;
      exception when others then
        v_err := v_t || ': ' || sqlerrm;
      end;
    end loop;
    exit when cardinality(v_left) = 0;
    if not v_progress or v_pass > 50 then
      raise exception 'Could not delete the company records (%).', v_err;
    end if;
  end loop;

  -- The users: their roles, ceilings and other personal rows go with the profile.
  delete from public.profiles where company_id = p_company;

  -- Rows written by triggers during the deletes above (audit trail, notifications).
  foreach v_t in array v_tables loop
    execute format('delete from public.%I where company_id = $1', v_t) using p_company;
  end loop;

  delete from public.companies where id = p_company;
  return v_users;
end;
$$;

revoke all on function public.platform_delete_company(uuid) from public, anon;
grant execute on function public.platform_delete_company(uuid) to authenticated;
