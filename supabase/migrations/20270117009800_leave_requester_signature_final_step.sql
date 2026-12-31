-- Leave requests: the requester signs the request (requester_signature), shown on Submitted in the
-- action history. The action history also shows the last step's signature on staged requests (the HOD's
-- final approval of a leave request, an outstation, a petty cash request, a timesheet or a maintenance
-- invoice): that signature is kept on the record itself, as approver_signature.

alter table public.leave_requests add column if not exists requester_signature jsonb;

create or replace function public.request_actions(p_table text, p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_resource text;
  v_row jsonb;
  v_out jsonb;
  v_final_step text;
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

  -- Staged requests: the last step's signature is kept on the record itself, not as a step sign-off.
  if public.is_staged(p_table) then
    select s.step into v_final_step from public.staged_steps(p_table) s order by s.ord desc limit 1;
  end if;

  with ev as (
    -- Sent before the approval events were kept: the request itself stands for its sending.
    select 0 as ord, coalesce((v_row ->> 'submitted_at')::timestamptz, (v_row ->> 'created_at')::timestamptz) as at, 'submitted' as action, null::text as step,
           (v_row ->> 'created_by')::uuid as actor_id, null::text as actor_name, null::text as actor_role, null::text as reason, null::text as via
    where v_row ->> 'created_at' is not null and coalesce(v_row ->> 'status', '') <> 'draft'
      and not exists (select 1 from public.approval_events e
                      where e.table_name = p_table and e.record_id = p_id and e.action in ('submitted', 'resubmitted'))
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
  ), ev2 as (
    -- The latest approval at each step: the record's own signature belongs to it.
    select ev.*, row_number() over (partition by ev.action, coalesce(ev.step, 'approval') order by ev.at desc) as latest
    from ev
  ), rows as (
    select ev2.*,
      -- The signature given with an approval: the step's sign-off, the plan review, the record's own
      -- signature (also when the approval came by email link, with nobody signed in), or the trip assignment.
      case when ev2.action in ('submitted', 'resubmitted') then
        -- The requester's own signature on the request (the timesheet: the coordinator who sends it).
        (select s from (values (v_row -> 'confirmation'), (v_row -> 'requester_signature'), (v_row -> 'coordinator_signature')) as c(s)
          where jsonb_typeof(c.s) = 'object' limit 1)
      when ev2.action = 'approved' then coalesce(
        (select s.signature from public.approval_signoffs s
          where s.table_name = p_table and s.record_id = p_id and s.step = ev2.step and s.signature is not null
          order by (s.signed_by is not distinct from ev2.actor_id) desc, abs(extract(epoch from s.created_at - ev2.at)) limit 1),
        (select j.signature from public.jmp_reviews j
          where p_table = 'vehicle_requests' and j.vehicle_request_id = p_id and j.step = ev2.step and j.signature is not null
          order by (j.reviewer_id is not distinct from ev2.actor_id) desc, j.signed_at desc nulls last limit 1),
        -- The record's own approver signature: the last step's (a single-step request: its approval).
        case when ev2.latest = 1 and jsonb_typeof(v_row -> 'approver_signature') = 'object'
              and coalesce(ev2.step, 'approval') = coalesce(v_final_step, 'approval')
             then v_row -> 'approver_signature' end,
        (select va.approver_signature from public.vehicle_assignments va
          where p_table = 'vehicle_requests' and va.vehicle_request_id = p_id and coalesce(ev2.step, 'approval') = 'approval'
            and ev2.latest = 1 and va.approver_signature is not null and va.deleted_at is null
          order by va.created_at desc limit 1))
      end as signature,
      (select s.signer_position from public.approval_signoffs s
        where s.table_name = p_table and s.record_id = p_id and s.step = ev2.step and s.signed_by is not distinct from ev2.actor_id
        order by abs(extract(epoch from s.created_at - ev2.at)) limit 1) as signed_position
    from ev2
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
