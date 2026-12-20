-- Petty cash transactions: "Verified by" shows the person's full name and their role, for example
-- "Amani Mushi (Fleet manager)", not the name of the step.

-- The role of a person: their primary role, else any role they have, else their job title.
create or replace function public.person_role_label(p_user uuid)
returns text language sql stable security definer set search_path = public as $$
  select coalesce(
    (select r.name from public.user_roles ur join public.roles r on r.id = ur.role_id
      where ur.user_id = p_user order by ur.is_primary desc, r.is_owner desc, r.is_admin desc, r.name limit 1),
    (select nullif(trim(p.job_title), '') from public.profiles p where p.id = p_user));
$$;
revoke execute on function public.person_role_label(uuid) from public, anon;
grant execute on function public.person_role_label(uuid) to authenticated, service_role;

-- Each verifier of the transaction in this round, as "Full name (Role)", one per line.
create or replace function public.petty_cash_txn_verifiers(p_id uuid, p_final uuid)
returns text language sql stable security definer set search_path = public as $$
  with offs as (
    select s.signer_name, s.signed_by, s.created_at from public.approval_signoffs s
    where s.table_name = 'petty_cash_transactions' and s.record_id = p_id
      -- This round only (a transaction sent again after a rejection starts over).
      and s.created_at >= coalesce((select x.submitted_at from public.petty_cash_transactions x where x.id = p_id), '-infinity'::timestamptz)
  ), who as (
    select o.created_at,
      coalesce(nullif(o.signer_name, ''), (select nullif(p.full_name, '') from public.profiles p where p.id = o.signed_by), 'Someone') as name,
      coalesce(public.person_role_label(o.signed_by), 'Fleet manager') as role
    from offs o
    union all
    select 'infinity'::timestamptz,
      coalesce(nullif(p.full_name, ''), 'Someone'),
      coalesce(public.person_role_label(p.id), 'Fleet manager')
    from public.profiles p
    where p.id = p_final and not exists (select 1 from offs o where o.signed_by = p_final)
  )
  select nullif((select string_agg(w.name || ' (' || w.role || ')', chr(10) order by w.created_at) from who w), '');
$$;
revoke execute on function public.petty_cash_txn_verifiers(uuid, uuid) from public, anon, authenticated;
grant execute on function public.petty_cash_txn_verifiers(uuid, uuid) to service_role;

-- Transactions verified so far.
update public.petty_cash_transactions t
set verified_by = public.petty_cash_txn_verifiers(t.id, t.approved_by)
where t.deleted_at is null and t.status = 'approved';
