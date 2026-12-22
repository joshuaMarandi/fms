-- Delete one user of a company (Settings > Users). The app removes the login account
-- (auth user) afterwards with the Auth admin API.
-- Their records stay as company history, unlinked from the account (timesheets, trip,
-- petty cash requests and leave plans keep the name they stored). Leave balances and chat
-- messages go with the person; a driver record stays, without the login link.

create or replace function public.delete_company_user(p_user uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_company uuid;
begin
  select company_id into v_company from public.profiles where id = p_user;
  if not found then
    raise exception 'User not found' using errcode = 'P0002';
  end if;
  if p_user = auth.uid() then
    raise exception 'You cannot delete your own account' using errcode = '42501';
  end if;
  if exists (select 1 from public.user_roles ur join public.roles r on r.id = ur.role_id where ur.user_id = p_user and r.is_owner) then
    raise exception 'A system owner account cannot be deleted' using errcode = '42501';
  end if;
  if not public.is_owner() then
    if v_company is distinct from public.my_company_id() or not public.has_permission('settings.users', 'edit') then
      raise exception 'You are not allowed to delete this user' using errcode = '42501';
    end if;
    if exists (select 1 from public.user_roles ur join public.roles r on r.id = ur.role_id where ur.user_id = p_user and r.is_admin) and not public.is_admin() then
      raise exception 'Only an admin can delete an admin' using errcode = '42501';
    end if;
  end if;

  update public.vehicle_requests set requester_id = null where requester_id = p_user;
  update public.timesheets set employee_id = null where employee_id = p_user;
  update public.leave_requests set employee_id = null where employee_id = p_user;
  update public.petty_cash_requests set requester_id = null where requester_id = p_user;
  update public.leave_plans set employee_id = null where employee_id = p_user;
  update public.drivers set profile_id = null where profile_id = p_user;
  delete from public.chat_messages where author_id = p_user;
  delete from public.leave_balances where employee_id = p_user;
  delete from public.profiles where id = p_user;
end;
$$;

revoke all on function public.delete_company_user(uuid) from public, anon;
grant execute on function public.delete_company_user(uuid) to authenticated;
