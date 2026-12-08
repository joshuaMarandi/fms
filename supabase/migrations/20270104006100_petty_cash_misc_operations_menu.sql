-- (1) Menu: Tyres, Car washing and Miscellaneous expenses are recorded under Vehicle operations again.
--     Fleet expenses shows them as Tyres cost, Car wash cost and Miscellaneous expenses records, read
--     from those records (nothing is added there). The new keys start with the old ones, so the same
--     permissions and packages cover them.
-- (2) Petty cash requests are approved (not verified) by the fleet manager, then the HOD.
-- (3) Petty cash transactions are verified by the fleet manager only.
-- (4) When the balance in hand of a petty cash is below 30,000 TZS, the HOD verifies the list of all
--     its transactions (once, with their signature); the HOD is told when the balance drops below it.
-- (5) Each petty cash transaction says the vehicle it was spent on.
-- (6) Every verified petty cash transaction is also a miscellaneous expense, marked as from petty
--     cash with the person whose petty cash it is. It is changed on the transaction only.

-- ---------------------------------------------------------------------------
-- (1) Menu
-- ---------------------------------------------------------------------------
update public.resources set parent_key = 'daily_use', sort_order = 407 where key = 'expenses.tyres';
update public.resources set parent_key = 'daily_use', sort_order = 408 where key = 'expenses.washing';
update public.resources set parent_key = 'daily_use', sort_order = 409 where key = 'expenses.misc';

insert into public.resources (key, parent_key, name, label_prefix, path, icon, sort_order, has_reminders, is_request)
select v.key, 'expenses', v.name, r.label_prefix, v.path, r.icon, v.sort_order, false, false
from (values
  ('expenses.tyres.cost', 'expenses.tyres', 'Tyres cost', '/expenses/tyres-cost', 604),
  ('expenses.washing.cost', 'expenses.washing', 'Car wash cost', '/expenses/wash-cost', 605),
  ('expenses.misc.records', 'expenses.misc', 'Miscellaneous expenses records', '/expenses/misc-records', 606)
) v(key, from_key, name, path, sort_order)
join public.resources r on r.key = v.from_key
on conflict (key) do update set parent_key = excluded.parent_key, name = excluded.name, path = excluded.path, icon = excluded.icon, sort_order = excluded.sort_order;

-- ---------------------------------------------------------------------------
-- (2), (3) Steps and their names
-- ---------------------------------------------------------------------------
create or replace function public.staged_steps(p_table text)
returns table (step text, resource text, ord integer) language sql immutable as $$
  select s.step, s.resource, s.ord from (values
    ('leave_requests', 'approval', 'expenses.leave.requests', 1),
    ('leave_requests', 'hr_review', 'expenses.leave.requests.hr', 2),
    ('leave_requests', 'hod_approval', 'expenses.leave.requests.hod', 3),
    ('outstation_requests', 'approval', 'expenses.admin.outstation', 1),
    ('outstation_requests', 'hod_verify', 'expenses.admin.outstation.hod', 2),
    ('petty_cash_requests', 'approval', 'expenses.admin.petty_cash', 1),
    ('petty_cash_requests', 'hod_approval', 'expenses.admin.petty_cash.hod', 2),
    ('petty_cash_transactions', 'approval', 'expenses.admin.petty_cash', 1),
    ('timesheets', 'approval', 'expenses.timesheet', 1),
    ('timesheets', 'hod_approval', 'expenses.timesheet.hod', 2),
    ('maintenance_invoices', 'approval', 'expenses.maintenance.costs', 1),
    ('maintenance_invoices', 'hod_approval', 'expenses.maintenance.costs.hod', 2)
  ) s(tbl, step, resource, ord)
  where s.tbl = p_table;
$$;

create or replace function public.workflow_step_label_for(p_table text, p_step text)
returns text language sql immutable as $$
  select case
    when p_table = 'petty_cash_requests' and p_step = 'approval' then 'Fleet manager approval'
    when p_table = 'petty_cash_requests' and p_step = 'hod_approval' then 'HOD approval'
    when p_table = 'petty_cash_transactions' then 'Fleet manager verification'
    when p_table = 'outstation_requests' and p_step = 'hod_verify' then 'HOD final approval'
    else public.workflow_step_label(p_step) end;
$$;

-- Who verified a transaction: the fleet manager (the only step now). Transactions verified before
-- by the fleet manager and then the HOD keep both names.
create or replace function public.petty_cash_txn_verifiers(p_id uuid, p_final uuid)
returns text language sql stable security definer set search_path = public as $$
  with offs as (
    select s.signer_name, s.signed_by, s.created_at from public.approval_signoffs s
    where s.table_name = 'petty_cash_transactions' and s.record_id = p_id
      -- This round only (a transaction sent again after a rejection starts over).
      and s.created_at >= coalesce((select x.submitted_at from public.petty_cash_transactions x where x.id = p_id), '-infinity'::timestamptz)
  )
  select nullif(concat_ws(chr(10),
    (select string_agg(coalesce(nullif(o.signer_name, ''), 'Someone') || ' (Fleet manager verification)', chr(10) order by o.created_at) from offs o),
    (select coalesce(nullif(p.full_name, ''), 'Someone') || case when exists (select 1 from offs) then ' (HOD verification)' else ' (Fleet manager verification)' end
       from public.profiles p where p.id = p_final and not exists (select 1 from offs o where o.signed_by = p_final))), '');
$$;

-- Transactions waiting on the HOD step, which is gone: verified by the fleet manager already, so
-- they are verified now, by that fleet manager.
do $$
declare
  r record;
begin
  perform set_config('fms.approving', 'on', true);
  for r in
    select t.id, s.signed_by, s.signer_name, s.signature, s.created_at
    from public.petty_cash_transactions t
    join lateral (
      select x.signed_by, x.signer_name, x.signature, x.created_at from public.approval_signoffs x
      where x.table_name = 'petty_cash_transactions' and x.record_id = t.id and x.step = 'approval'
      order by x.created_at desc limit 1
    ) s on true
    where t.deleted_at is null and t.status = 'submitted' and t.approval_step = 'hod_verify'
  loop
    update public.petty_cash_transactions
    set status = 'approved', approved_by = r.signed_by, approved_at = r.created_at, approver_signature = r.signature, approval_step = 'approval'
    where id = r.id;
  end loop;
  perform set_config('fms.approving', 'off', true);
end $$;
-- Any left there without a sign-off go back to the fleet manager.
update public.petty_cash_transactions set approval_step = 'approval'
where deleted_at is null and status = 'submitted' and approval_step = 'hod_verify';

update public.petty_cash_transactions t
set verified_by = public.petty_cash_txn_verifiers(t.id, case when t.status = 'approved' then t.approved_by end)
where t.deleted_at is null and t.status = 'approved';

-- ---------------------------------------------------------------------------
-- (4) HOD verification of all the transactions, when the balance is low
-- ---------------------------------------------------------------------------
alter table public.petty_cash_requests
  add column if not exists hod_list_verified_at timestamptz,
  add column if not exists hod_list_verified_by uuid,
  add column if not exists hod_list_verifier_name text,
  add column if not exists hod_list_signature jsonb,
  add column if not exists hod_list_count integer,
  add column if not exists hod_list_total_tzs numeric(14,2);

create or replace function public.petty_cash_hod_threshold()
returns numeric language sql immutable as $$ select 30000::numeric $$;

create or replace function public.verify_petty_cash_list(p_request uuid, p_signature jsonb default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v public.petty_cash_requests;
  v_scope text;
  v_waiting integer;
  v_count integer;
  v_total numeric;
  v_name text;
  v_after jsonb;
begin
  select * into v from public.petty_cash_requests where id = p_request and deleted_at is null;
  if v.id is null or v.company_id is distinct from public.my_company_id() then
    raise exception 'Petty cash not found' using errcode = 'P0002';
  end if;
  v_scope := public.permission_scope_for(auth.uid(), 'expenses.admin.petty_cash.hod', 'approve')::text;
  if v_scope is null or (v_scope = 'own' and v.created_by is distinct from auth.uid()) then
    raise exception 'Only the HOD verifies the transactions of a petty cash' using errcode = '42501', hint = 'permission_denied';
  end if;
  if v.status <> 'approved' then
    raise exception 'The petty cash is not approved' using errcode = '23514', hint = 'not_approved';
  end if;
  if coalesce(v.amount_received_tzs, 0) - coalesce(v.amount_spent_tzs, 0) >= public.petty_cash_hod_threshold() then
    raise exception 'The HOD verifies the transactions when the balance in hand is below % TZS', to_char(public.petty_cash_hod_threshold(), 'FM999,999,999') using errcode = '23514', hint = 'balance_not_low';
  end if;
  select count(*) filter (where status = 'submitted'), count(*) filter (where status = 'approved'), coalesce(sum(amount_tzs) filter (where status = 'approved'), 0)
    into v_waiting, v_count, v_total
  from public.petty_cash_transactions where petty_cash_request_id = p_request and deleted_at is null;
  if v_waiting > 0 then
    raise exception 'Some transactions are still waiting for the fleet manager to verify them' using errcode = '23514', hint = 'transactions_waiting';
  end if;
  if v_count = 0 then
    raise exception 'There are no verified transactions to verify' using errcode = '23514', hint = 'no_transactions';
  end if;
  select full_name into v_name from public.profiles where id = auth.uid();
  update public.petty_cash_requests set
    hod_list_verified_at = now(),
    hod_list_verified_by = auth.uid(),
    hod_list_verifier_name = v_name,
    hod_list_signature = coalesce(p_signature, public.my_default_signature()),
    hod_list_count = v_count,
    hod_list_total_tzs = v_total
  where id = p_request
  returning to_jsonb(petty_cash_requests.*) into v_after;
  perform public.audit_write('hod_verify_transactions', 'petty_cash_requests', p_request::text, to_jsonb(v), v_after, v.company_id);
  return jsonb_build_object('count', v_count, 'total', v_total);
end;
$$;
grant execute on function public.verify_petty_cash_list(uuid, jsonb) to authenticated;

-- The HOD is told when the balance in hand drops below the threshold.
create or replace function public.petty_cash_low_balance_notify()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_old numeric := coalesce(old.amount_received_tzs, 0) - coalesce(old.amount_spent_tzs, 0);
  v_new numeric := coalesce(new.amount_received_tzs, 0) - coalesce(new.amount_spent_tzs, 0);
begin
  if new.deleted_at is null and new.status = 'approved' and coalesce(new.amount_received_tzs, 0) > 0
     and v_new < public.petty_cash_hod_threshold() and v_old >= public.petty_cash_hod_threshold() then
    perform public.notify_approvers(new.company_id, 'expenses.admin.petty_cash.hod',
      'Petty cash to verify',
      coalesce(nullif(new.requester_name, ''), 'A petty cash') || ': the balance in hand is ' || to_char(v_new, 'FM999,999,990') || ' TZS. Verify the list of its transactions.',
      '/administration/petty-cash/' || new.id);
  end if;
  return null;
end;
$$;
drop trigger if exists petty_cash_low_balance_notify on public.petty_cash_requests;
create trigger petty_cash_low_balance_notify after update of amount_spent_tzs, amount_received_tzs on public.petty_cash_requests
  for each row execute function public.petty_cash_low_balance_notify();

-- ---------------------------------------------------------------------------
-- (5) Vehicle of a transaction
-- ---------------------------------------------------------------------------
alter table public.petty_cash_transactions add column if not exists vehicle_id uuid references public.vehicles(id);
create index if not exists petty_cash_transactions_vehicle_idx on public.petty_cash_transactions (vehicle_id) where deleted_at is null;

-- ---------------------------------------------------------------------------
-- (6) Verified transactions are miscellaneous expenses
-- ---------------------------------------------------------------------------
alter table public.misc_expenses
  add column if not exists source text not null default 'direct',
  add column if not exists petty_cash_transaction_id uuid references public.petty_cash_transactions(id) on delete cascade,
  add column if not exists petty_cash_request_id uuid references public.petty_cash_requests(id) on delete set null,
  add column if not exists petty_cash_owner text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'misc_expenses_source_check') then
    alter table public.misc_expenses add constraint misc_expenses_source_check check (source in ('direct', 'petty_cash'));
  end if;
end $$;
create unique index if not exists misc_expenses_petty_cash_txn_key on public.misc_expenses (petty_cash_transaction_id) where petty_cash_transaction_id is not null;

-- Copy (or take back) one transaction.
create or replace function public.petty_cash_txn_misc_sync(p_txn uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  x record;
begin
  perform set_config('fms.petty_cash_sync', 'on', true);
  select t.*, r.requester_name, r.purpose into x
  from public.petty_cash_transactions t join public.petty_cash_requests r on r.id = t.petty_cash_request_id
  where t.id = p_txn;
  if x.id is null or x.deleted_at is not null or x.status <> 'approved' then
    -- Taken out completely (a soft delete would need the user's right to delete expenses).
    delete from public.misc_expenses where petty_cash_transaction_id = p_txn;
  elsif exists (select 1 from public.misc_expenses where petty_cash_transaction_id = p_txn) then
    update public.misc_expenses set
      expense_date = x.txn_date, vehicle_id = x.vehicle_id, description = x.description, quantity = x.quantity, unit = x.unit,
      unit_price_tzs = x.price_tzs, petty_cash_request_id = x.petty_cash_request_id, petty_cash_owner = x.requester_name,
      notes = nullif(trim(coalesce(x.purpose, '')), '')
    where petty_cash_transaction_id = p_txn;
  else
    insert into public.misc_expenses (company_id, expense_date, vehicle_id, description, quantity, unit, unit_price_tzs, notes, source, petty_cash_transaction_id, petty_cash_request_id, petty_cash_owner, created_by)
    values (x.company_id, x.txn_date, x.vehicle_id, x.description, x.quantity, x.unit, x.price_tzs, nullif(trim(coalesce(x.purpose, '')), ''), 'petty_cash', x.id, x.petty_cash_request_id, x.requester_name, x.created_by);
  end if;
  perform set_config('fms.petty_cash_sync', '', true);
end;
$$;

create or replace function public.petty_cash_txn_to_misc()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform public.petty_cash_txn_misc_sync(coalesce(new.id, old.id));
  return null;
end;
$$;
drop trigger if exists petty_cash_txn_to_misc on public.petty_cash_transactions;
create trigger petty_cash_txn_to_misc after insert or update on public.petty_cash_transactions
  for each row execute function public.petty_cash_txn_to_misc();

-- The person's name follows the petty cash.
create or replace function public.petty_cash_owner_to_misc()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.requester_name is distinct from old.requester_name then
    perform set_config('fms.petty_cash_sync', 'on', true);
    update public.misc_expenses set petty_cash_owner = new.requester_name where petty_cash_request_id = new.id;
    perform set_config('fms.petty_cash_sync', '', true);
  end if;
  return null;
end;
$$;
drop trigger if exists petty_cash_owner_to_misc on public.petty_cash_requests;
create trigger petty_cash_owner_to_misc after update of requester_name on public.petty_cash_requests
  for each row execute function public.petty_cash_owner_to_misc();

-- A petty cash expense is changed on its transaction, not in miscellaneous expenses.
create or replace function public.misc_expenses_petty_cash_guard()
returns trigger language plpgsql as $$
begin
  if coalesce(current_setting('fms.petty_cash_sync', true), '') = 'on' then
    return coalesce(new, old);
  end if;
  if tg_op = 'INSERT' then
    if new.source = 'petty_cash' or new.petty_cash_transaction_id is not null then
      raise exception 'Petty cash expenses come from the petty cash transactions' using errcode = '23514', hint = 'petty_cash_expense';
    end if;
    return new;
  end if;
  if old.source = 'petty_cash' then
    raise exception 'This expense comes from petty cash: change it on its petty cash transaction' using errcode = '23514', hint = 'petty_cash_expense';
  end if;
  if tg_op = 'UPDATE' and (new.source is distinct from old.source or new.petty_cash_transaction_id is distinct from old.petty_cash_transaction_id) then
    raise exception 'The source of an expense cannot be changed' using errcode = '23514', hint = 'petty_cash_expense';
  end if;
  return coalesce(new, old);
end;
$$;
drop trigger if exists misc_expenses_petty_cash_guard on public.misc_expenses;
create trigger misc_expenses_petty_cash_guard before insert or update or delete on public.misc_expenses
  for each row execute function public.misc_expenses_petty_cash_guard();

-- Transactions verified so far.
select public.petty_cash_txn_misc_sync(t.id)
from public.petty_cash_transactions t
where t.deleted_at is null and t.status = 'approved';
