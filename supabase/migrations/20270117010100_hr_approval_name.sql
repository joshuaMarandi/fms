-- Leave requests: the HR step is called "HR approval" (was "HR review") in emails, SMS, the stamp,
-- the waiting box, the action history and the roles screen.

create or replace function public.workflow_step_label(p_step text)
returns text language sql immutable as $$
  select case p_step
    when 'approval' then 'Approval'
    when 'hr_review' then 'HR approval'
    when 'hod_approval' then 'HOD final approval'
    when 'hod_verify' then 'HOD verification'
    when 'prepare' then 'Prepare and upload the journey management plan'
    when 'requester' then 'Requester signs the journey management plan'
    when 'hse_manager' then 'HSE manager sign-off (journey management plan)'
    when 'control_room' then 'Control room (journey management plan)'
    when 'emergency_commander' then 'Emergency response commander (journey management plan)'
    else initcap(replace(p_step, '_', ' ')) end;
$$;

update public.resources set name = 'Leave requests: HR approval' where key = 'expenses.leave.requests.hr';
