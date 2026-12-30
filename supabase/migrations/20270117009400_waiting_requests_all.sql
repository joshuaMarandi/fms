-- Requests waiting on the signed-in person, of every kind (not only vehicle requests): the box on
-- the right of every page that stays until they act or skip it for 5 minutes. A request counts when
-- the authoriser's stamp would show on it (my_pending_step): it is at a step this person acts on and
-- they did not raise it.

create or replace function public.my_waiting_requests_all()
returns table (record_id uuid, table_name text, step text, step_label text, kind text, request text, summary text, requester text, since timestamptz, path text)
language plpgsql stable security definer set search_path = public as $$
declare
  v_me uuid := auth.uid();
  v_company uuid := public.my_company_id();
  t record;
  x record;
  v_pending jsonb;
  v_summary jsonb;
  n integer := 0;
begin
  if v_me is null or v_company is null then
    return;
  end if;
  for t in
    select tr.table_name, tr.resource_key, r.path as base_path
    from public.table_resources tr
    left join public.resources r on r.key = tr.resource_key
    where tr.is_request
  loop
    for x in execute format(
      'select y.id, y.created_at from public.%I y
       where y.company_id = $1 and y.deleted_at is null and y.status::text in (''submitted'', ''approved'')
         and y.created_by is distinct from $2
       order by y.created_at desc limit 100', t.table_name)
      using v_company, v_me
    loop
      v_pending := public.my_pending_step(t.table_name, x.id);
      continue when v_pending is null;
      v_summary := public.workflow_request_summary(t.table_name, x.id);
      record_id := x.id;
      table_name := t.table_name;
      step := v_pending ->> 'step';
      step_label := v_pending ->> 'label';
      kind := v_pending ->> 'kind';
      request := public.workflow_request_label(t.table_name);
      summary := v_summary ->> 'summary';
      requester := v_summary ->> 'requester';
      since := x.created_at;
      path := coalesce(v_summary ->> 'path', t.base_path || '/' || x.id);
      return next;
      n := n + 1;
      exit when n >= 50;
    end loop;
    exit when n >= 50;
  end loop;
end;
$$;
revoke all on function public.my_waiting_requests_all() from public, anon;
grant execute on function public.my_waiting_requests_all() to authenticated;
