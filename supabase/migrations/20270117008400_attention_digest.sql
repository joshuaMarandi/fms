-- After signing in, each person sees one pop-up with the work waiting for them: requests at a step they
-- approve or verify, and alerts they have not read. Items that came in since their last sign-in are
-- marked new. The pop-up shows once per sign-in (any device).

alter table public.profiles add column if not exists attention_session text;
alter table public.profiles add column if not exists attention_seen_at timestamptz;

-- The current sign-in: the session id in the token (else the time of the last sign-in).
create or replace function public.current_sign_in_key()
returns text language sql stable security definer set search_path = public, auth as $$
  select coalesce(nullif(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'session_id', ''), (select u.last_sign_in_at::text from auth.users u where u.id = auth.uid()));
$$;
revoke execute on function public.current_sign_in_key() from public, anon;
grant execute on function public.current_sign_in_key() to authenticated;

-- The page of a request.
create or replace function public.request_path(p_table text, p_id uuid)
returns text language sql immutable as $$
  select case p_table
    when 'outstation_requests' then '/administration/outstation/'
    when 'petty_cash_requests' then '/administration/petty-cash/'
    when 'petty_cash_transactions' then '/administration/petty-cash/transactions/'
    when 'fuel_requests' then '/daily-use/fuel-requests/'
    when 'vehicle_requests' then '/daily-use/trip-requests/'
    when 'leave_requests' then '/expenses/leave/requests/'
    when 'maintenance_invoices' then '/expenses/maintenance/costs/invoices/'
    when 'tyre_requests' then '/expenses/tyres/'
    when 'wash_requests' then '/expenses/washing/'
    when 'timesheets' then '/expenses/timesheet/' end || p_id::text;
$$;

-- What is waiting for the signed-in person, and whether this sign-in has seen it yet.
create or replace function public.my_attention_digest()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_me uuid := auth.uid();
  v_company uuid := public.my_company_id();
  v_key text := public.current_sign_in_key();
  v_seen_key text;
  v_since timestamptz;
  t record;
  r record;
  v_step text;
  v_resource text;
  v_row jsonb;
  v_sum jsonb;
  v_reg text;
  v_items jsonb := '[]'::jsonb;
  v_at timestamptz;
begin
  if v_me is null or v_company is null then
    return jsonb_build_object('show', false, 'items', '[]'::jsonb);
  end if;
  select attention_session, attention_seen_at into v_seen_key, v_since from public.profiles where id = v_me;

  -- Requests at a step this person decides.
  for t in select tr.table_name, tr.resource_key from public.table_resources tr where tr.is_request order by tr.table_name loop
    if public.request_path(t.table_name, gen_random_uuid()) is null then continue; end if;
    for r in execute format('select x.id, to_jsonb(x.*) as j from public.%I x where x.company_id = $1 and x.status = ''submitted'' and x.deleted_at is null order by coalesce(x.submitted_at, x.created_at) limit 200', t.table_name)
      using v_company
    loop
      v_row := r.j;
      v_step := null;
      v_resource := null;
      if public.is_staged(t.table_name) or t.table_name = 'vehicle_requests' then
        select o_step, o_resource into v_step, v_resource from public.workflow_current_step(t.table_name, r.id);
        if v_step is null then continue; end if;
      else
        v_step := 'approval';
        v_resource := t.resource_key;
      end if;

      if v_step = 'requester' then
        -- The requester signs their own journey management plan.
        if (v_row ->> 'created_by')::uuid is distinct from v_me then continue; end if;
      else
        if (v_row ->> 'created_by')::uuid = v_me or v_resource is null then continue; end if;
        if not public.row_access(v_resource, 'approve', v_company, (v_row ->> 'created_by')::uuid, nullif(v_row ->> 'driver_id', '')::uuid) then continue; end if;
      end if;

      v_sum := public.workflow_request_summary(t.table_name, r.id);
      v_reg := null;
      if v_sum is null and nullif(v_row ->> 'vehicle_id', '') is not null then
        select registration into v_reg from public.vehicles where id = (v_row ->> 'vehicle_id')::uuid;
      end if;
      v_at := coalesce(nullif(v_row ->> 'submitted_at', '')::timestamptz, (v_row ->> 'created_at')::timestamptz);
      v_items := v_items || jsonb_build_object(
        'kind', 'request',
        'table', t.table_name,
        'id', r.id,
        'step', v_step,
        'step_label', public.workflow_step_label(v_step),
        'verify', t.table_name = 'petty_cash_transactions',
        'summary', coalesce(v_sum ->> 'summary', v_reg),
        'requester', coalesce(nullif(v_sum ->> 'requester', ''), (select full_name from public.profiles where id = (v_row ->> 'created_by')::uuid)),
        'at', v_at,
        'path', public.request_path(t.table_name, r.id),
        'is_new', v_since is null or v_at > v_since);
    end loop;
  end loop;

  -- Alerts not read yet (reminders, expiring documents, missed logs, messages).
  for r in
    select n.id, n.kind, n.title, n.body, n.link, n.created_at from public.notifications n
    where n.user_id = v_me and n.read_at is null
    order by n.created_at desc limit 30
  loop
    v_items := v_items || jsonb_build_object(
      'kind', 'notice',
      'id', r.id,
      'notice_kind', r.kind,
      'summary', r.title,
      'body', r.body,
      'at', r.created_at,
      'path', coalesce(nullif(r.link, ''), '/notifications'),
      'is_new', v_since is null or r.created_at > v_since);
  end loop;

  return jsonb_build_object(
    'show', v_key is not null and v_key is distinct from v_seen_key,
    'since', v_since,
    'items', v_items);
end;
$$;
revoke execute on function public.my_attention_digest() from public, anon;
grant execute on function public.my_attention_digest() to authenticated;

-- This sign-in has seen the pop-up: it does not show again until the next sign-in.
create or replace function public.ack_attention_digest()
returns void language sql volatile security definer set search_path = public as $$
  update public.profiles set attention_session = public.current_sign_in_key(), attention_seen_at = now() where id = auth.uid();
$$;
revoke execute on function public.ack_attention_digest() from public, anon;
grant execute on function public.ack_attention_digest() to authenticated;
