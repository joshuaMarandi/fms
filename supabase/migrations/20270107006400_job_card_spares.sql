-- Job cards: each line of the work carried out lists the spares used on it (spare, quantity, unit
-- price), as many as needed. The line's spare parts text and cost, and from them the job card's
-- spare parts cost and total, are worked out here.

alter table public.maintenance_cost_lines add column if not exists parts jsonb not null default '[]'::jsonb;
alter table public.maintenance_cost_lines drop constraint if exists maintenance_cost_lines_parts_check;
alter table public.maintenance_cost_lines add constraint maintenance_cost_lines_parts_check check (jsonb_typeof(parts) = 'array');

create or replace function public.maintenance_cost_lines_parts()
returns trigger language plpgsql set search_path = public as $$
declare
  e jsonb;
  qty numeric;
  price numeric;
  txt text[] := '{}';
  total numeric := 0;
begin
  if tg_op = 'UPDATE' then
    -- Lines whose spares did not change keep what they have.
    if new.parts is not distinct from old.parts then
      return new;
    end if;
  elsif new.parts = '[]'::jsonb then
    return new;
  end if;
  for e in select x from jsonb_array_elements(new.parts) x loop
    if coalesce(trim(e ->> 'part'), '') = '' then
      raise exception 'Each spare needs a name' using errcode = '22023';
    end if;
    qty := coalesce(nullif(e ->> 'quantity', '')::numeric, 0);
    price := coalesce(nullif(e ->> 'unit_cost_tzs', '')::numeric, 0);
    if qty <= 0 or price < 0 then
      raise exception 'Spare %: the quantity must be above 0 and the price 0 or more', trim(e ->> 'part') using errcode = '22023';
    end if;
    txt := txt || (trim(e ->> 'part') || case when qty = 1 then '' else ' × ' || rtrim(to_char(qty, 'FM999999990.99'), '.') end);
    total := total + qty * price;
  end loop;
  new.spare_parts := nullif(array_to_string(txt, ', '), '');
  new.parts_cost_tzs := case when cardinality(txt) = 0 then null else round(total, 2) end;
  return new;
end;
$$;
revoke execute on function public.maintenance_cost_lines_parts() from public, anon, authenticated;
grant execute on function public.maintenance_cost_lines_parts() to service_role;

drop trigger if exists maintenance_cost_lines_parts on public.maintenance_cost_lines;
create trigger maintenance_cost_lines_parts before insert or update on public.maintenance_cost_lines
  for each row execute function public.maintenance_cost_lines_parts();

-- Lines recorded before: what was typed becomes one spare at its cost (the totals stay the same).
update public.maintenance_cost_lines
set parts = jsonb_build_array(jsonb_build_object('part', coalesce(nullif(trim(spare_parts), ''), 'Spare parts'), 'quantity', 1, 'unit_cost_tzs', coalesce(parts_cost_tzs, 0)))
where parts = '[]'::jsonb and deleted_at is null and (nullif(trim(spare_parts), '') is not null or coalesce(parts_cost_tzs, 0) > 0);
