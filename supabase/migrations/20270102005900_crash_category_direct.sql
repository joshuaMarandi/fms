-- Crash category chosen directly (C, M, S or O, as in the company HSE document), not worked out from
-- a detailed outcome. Records classified before keep their category; a detailed outcome that no
-- longer matches the chosen category is cleared.

create or replace function public.incidents_crash_category()
returns trigger language plpgsql as $$
begin
  if new.incident_type = 'near_miss' then
    new.crash_subcategory := null;
    new.crash_category := null;
    return new;
  end if;
  if new.crash_category is null and new.crash_subcategory is not null then
    -- Older records: the category from the detailed outcome.
    new.crash_category := case left(new.crash_subcategory, 1)
      when 'c' then 'C' when 'm' then 'M' when 's' then 'S' when 'o' then 'O' end;
  elsif new.crash_subcategory is not null and upper(left(new.crash_subcategory, 1)) is distinct from new.crash_category then
    new.crash_subcategory := null;
  end if;
  return new;
end;
$$;
