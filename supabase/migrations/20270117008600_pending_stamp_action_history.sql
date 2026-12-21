-- (1) The authoriser's stamp: the step of a request that waits on the signed-in person.
-- (2) Action history: every action on a request with the date, the person and their role as it was then.

-- The role of the person at the moment they acted (older events fall back to their role today).
alter table public.approval_events add column if not exists actor_role text;

create or replace function public.workflow_event(p_table text, p_id uuid, p_company uuid, p_step text, p_action text, p_reason text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  insert into public.approval_events (company_id, table_name, record_id, step, action, actor_id, actor_name, actor_role, reason, via)
  values (p_company, p_table, p_id, p_step, p_action, auth.uid(), (select full_name from public.profiles where id = auth.uid()),
          case when auth.uid() is null then null else public.person_role_label(auth.uid()) end,
          nullif(trim(coalesce(p_reason, '')), ''), case when coalesce(current_setting('fms.via', true), '') = 'link' then 'link' else 'app' end);
end;
$$;
revoke all on function public.workflow_event(text, uuid, uuid, text, text, text) from public, anon, authenticated;

-- The step of this request that waits on the signed-in person (verify or approve), else null.
-- The same rules as the sign-in pop-up: the person may decide the step and did not raise the request.
create or replace function public.my_pending_step(p_table text, p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_me uuid := auth.uid();
  v_company uuid := public.my_company_id();
  v_resource_key text;
  v_row jsonb;
  v_step text;
  v_resource text;
  v_label text;
begin
  if v_me is null or v_company is null then
    return null;
  end if;
  select tr.resource_key into v_resource_key from public.table_resources tr where tr.table_name = p_table and tr.is_request;
  if v_resource_key is null then
    return null;
  end if;
  execute format('select to_jsonb(x.*) from public.%I x where x.id = $1 and x.company_id = $2 and x.deleted_at is null', p_table)
    into v_row using p_id, v_company;
  if v_row is null then
    return null;
  end if;

  if public.is_staged(p_table) or p_table = 'vehicle_requests' then
    -- A trip request also waits on the HSE manager after it is approved (journey management plan).
    select o_step, o_resource into v_step, v_resource from public.workflow_current_step(p_table, p_id);
  elsif v_row ->> 'status' = 'submitted' then
    v_step := 'approval';
    v_resource := v_resource_key;
  end if;
  -- The requester's own steps (signing their plan) keep the requester's view.
  if v_step is null or v_resource is null or v_step in ('requester', 'prepare') then
    return null;
  end if;
  if (v_row ->> 'created_by')::uuid = v_me then
    return null;
  end if;
  if not public.row_access(v_resource, 'approve', v_company, (v_row ->> 'created_by')::uuid, nullif(v_row ->> 'driver_id', '')::uuid) then
    return null;
  end if;
  v_label := public.workflow_step_label_for(p_table, v_step);
  return jsonb_build_object(
    'step', v_step,
    'label', v_label,
    'kind', case when p_table = 'petty_cash_transactions' or v_label ~* 'verif' then 'verify' else 'approve' end);
end;
$$;
revoke all on function public.my_pending_step(text, uuid) from public, anon;
grant execute on function public.my_pending_step(text, uuid) to authenticated;

-- Every action on a request, oldest first (request_history stays as it is for the printed document): who (name and role then), what, which step, when, and the signature.
-- Shown to people of the company who may view these requests, and to the person who raised it.
create or replace function public.request_actions(p_table text, p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_resource text;
  v_row jsonb;
  v_out jsonb;
begin
  select tr.resource_key into v_resource from public.table_resources tr where tr.table_name = p_table and tr.is_request;
  if v_resource is null then
    return '[]'::jsonb;
  end if;
  execute format('select to_jsonb(x.*) from public.%I x where x.id = $1', p_table) into v_row using p_id;
  if v_row is null or (v_row ->> 'company_id')::uuid is distinct from public.my_company_id() then
    return '[]'::jsonb;
  end if;
  if not public.has_permission(v_resource, 'view') and (v_row ->> 'created_by')::uuid is distinct from auth.uid() then
    return '[]'::jsonb;
  end if;

  with ev as (
    -- Recorded
    select 0 as ord, (v_row ->> 'created_at')::timestamptz as at, 'created' as action, null::text as step,
           (v_row ->> 'created_by')::uuid as actor_id, null::text as actor_name, null::text as actor_role, null::text as reason, null::text as via
    where v_row ->> 'created_at' is not null
    union all
    select 1, e.created_at, e.action, e.step, e.actor_id, e.actor_name, e.actor_role, e.reason, e.via
    from public.approval_events e
    where e.table_name = p_table and e.record_id = p_id
    union all
    -- Decisions made before the approval events were kept: from the audit trail.
    select 1, a.created_at, case a.action when 'approve' then 'approved' else 'rejected' end, null, a.actor_id, null, null,
           case when a.action = 'reject' then a.after ->> 'rejection_reason' end, null
    from public.audit_log a
    where a.table_name = p_table and a.row_id = p_id::text and a.action in ('approve', 'reject')
      and not exists (select 1 from public.approval_events e where e.table_name = p_table and e.record_id = p_id)
  ), rows as (
    select ev.*,
      -- The signature given with an approval: the step's sign-off, the plan review, or the final decision.
      case when ev.action = 'approved' then coalesce(
        (select s.signature from public.approval_signoffs s
          where s.table_name = p_table and s.record_id = p_id and s.step = ev.step and s.signed_by is not distinct from ev.actor_id
            and abs(extract(epoch from s.created_at - ev.at)) < 120
          order by abs(extract(epoch from s.created_at - ev.at)) limit 1),
        (select j.signature from public.jmp_reviews j
          where p_table = 'vehicle_requests' and j.vehicle_request_id = p_id and j.step = ev.step and j.reviewer_id is not distinct from ev.actor_id
          order by j.signed_at desc nulls last limit 1),
        case when (v_row ->> 'approved_by')::uuid is not distinct from ev.actor_id
                  and abs(extract(epoch from (v_row ->> 'approved_at')::timestamptz - ev.at)) < 120
             then v_row -> 'approver_signature' end)
      end as signature,
      (select s.signer_position from public.approval_signoffs s
        where s.table_name = p_table and s.record_id = p_id and s.step = ev.step and s.signed_by is not distinct from ev.actor_id
          and abs(extract(epoch from s.created_at - ev.at)) < 120 limit 1) as signed_position
    from ev
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'action', r.action,
      'step', r.step,
      'step_label', case when r.step is null then null else public.workflow_step_label_for(p_table, r.step) end,
      'at', r.at,
      'name', coalesce(nullif(r.actor_name, ''), p.full_name),
      'role', coalesce(nullif(r.actor_role, ''), nullif(r.signed_position, ''), public.person_role_label(r.actor_id)),
      'reason', r.reason,
      'via', r.via,
      'signature', case when jsonb_typeof(r.signature) = 'object' then r.signature end)
    order by r.at, r.ord), '[]'::jsonb)
    into v_out
  from rows r
  left join public.profiles p on p.id = r.actor_id;
  return v_out;
end;
$$;
revoke all on function public.request_actions(text, uuid) from public, anon;
grant execute on function public.request_actions(text, uuid) to authenticated;
