#!/usr/bin/env bash
# Empty ONE company's records and fill it with a year of test data (scripts/reset-test-data.sql).
# Users, companies and the company's setup lists stay. Run on the server as root, from the app folder,
# after a backup:
#   bash scripts/reset-test-data.sh "Company name"          # shows what it would do, changes nothing
#   bash scripts/reset-test-data.sh "Company name" --yes    # does it (a few minutes)
#
# The database is found as in scripts/migrate.sh: DB_URL, or the Docker container DB_CONTAINER (from the
# environment or .env.local; default supabase-db).
set -euo pipefail
cd "$(dirname "$0")/.."

env_value() {
  [ -f .env.local ] || return 0
  grep -E "^$1=" .env.local | tail -1 | cut -d= -f2- | tr -d "\"'" || true
}
DB_CONTAINER="${DB_CONTAINER:-$(env_value DB_CONTAINER)}"
DB_CONTAINER="${DB_CONTAINER:-supabase-db}"
DB_URL="${DB_URL:-$(env_value DB_URL)}"

sql() {
  # Reads SQL from stdin.
  if [ -n "${DB_URL:-}" ]; then
    psql "$DB_URL" -v ON_ERROR_STOP=1 -q "$@"
  else
    docker exec -i "$DB_CONTAINER" psql -U postgres -d postgres -v ON_ERROR_STOP=1 -q "$@"
  fi
}

name="${1:-}"
if [ -z "$name" ]; then
  echo 'Usage: bash scripts/reset-test-data.sh "Company name" [--yes]'
  exit 1
fi

if [ -n "${DB_URL:-}" ]; then echo "Database: DB_URL"; else echo "Database: container $DB_CONTAINER"; fi

# The company, its users and what it has now.
sql -v company="$name" <<'SQL'
\pset footer off
select c.name as company,
       (select count(*) from public.profiles p where p.company_id = c.id and p.is_active) as users,
       (select string_agg(p.full_name, ', ') from public.profiles p join public.user_roles ur on ur.user_id = p.id
          join public.roles r on r.id = ur.role_id where p.company_id = c.id and p.is_active and r.is_admin) as admins,
       (select count(*) from public.vehicles v where v.company_id = c.id) as vehicles_now,
       (select count(*) from public.drivers d where d.company_id = c.id) as drivers_now
from public.companies c
where lower(trim(c.name)) = lower(trim(:'company')) and c.deleted_at is null;
SQL

if [ "${2:-}" != "--yes" ]; then
  echo
  echo "Nothing changed. If this is the right company (one row above, with an admin), run again with --yes:"
  echo "  bash scripts/reset-test-data.sh \"$name\" --yes"
  exit 0
fi

echo "Deleting the company's records and adding the test data (a few minutes)..."
sed "s/values ('Your company name')/values (:'company')/" scripts/reset-test-data.sql | sql -v company="$name"
echo "Done."
