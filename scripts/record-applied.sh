#!/usr/bin/env bash
# For a database where the FMS migrations were applied by hand (no public.fms_migrations yet).
# Looks for what each migration creates (a table, column or function), finds the newest migration
# that is clearly in the database, and records it and every migration before it as applied.
# migrate.sh then applies only the newer ones.
#
# Run as root from the app folder (it uses Docker, like migrate.sh):
#   bash scripts/record-applied.sh          shows what it found, changes nothing
#   bash scripts/record-applied.sh --yes    records them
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
  if [ -n "${DB_URL:-}" ]; then
    psql "$DB_URL" -v ON_ERROR_STOP=1 -q "$@"
  else
    docker exec -i "$DB_CONTAINER" psql -U postgres -d postgres -v ON_ERROR_STOP=1 -q "$@"
  fi
}
yes=false
[ "${1:-}" = "--yes" ] && yes=true
if [ -n "${DB_URL:-}" ]; then echo "Database: connection string (DB_URL)"; else echo "Database: container $DB_CONTAINER"; fi

fms_tables="$(echo "select count(*) from information_schema.tables where table_schema = 'public' and table_name in ('companies', 'vehicles', 'drivers', 'resources');" | sql -tA)"
if [ "$fms_tables" != "4" ]; then
  echo "Stopped: this does not look like the FMS database. Nothing was changed." >&2
  exit 1
fi
# Two steps: a query naming a table that does not exist fails as a whole.
if [ "$(echo "select to_regclass('public.fms_migrations') is not null;" | sql -tA)" = "t" ] \
  && [ "$(echo "select exists (select 1 from public.fms_migrations);" | sql -tA)" = "t" ]; then
  echo "Migrations are already recorded. Use bash scripts/migrate.sh --check instead."
  exit 0
fi

# What each migration leaves behind. Migrations not listed only replace functions or change data:
# they count as applied when a later listed one is.
tbl() { echo "select to_regclass('public.$1') is not null;"; }
col() { echo "select exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = '$1' and column_name = '$2');"; }
fn()  { echo "select to_regprocedure('public.$1') is not null;"; }
marker() {
  case "$1" in
    20261110000100_*) tbl companies ;;
    20261110000200_*) tbl vehicles ;;
    20261110000300_*) tbl table_resources ;;
    20261111000600_*) tbl packages ;;
    20261114001000_*) tbl fuel_prices ;;
    20261115001100_*) col companies logo_data ;;
    20261116001200_*) col service_schedules garage ;;
    20261117001300_*) col vehicles status_reason ;;
    20261118001400_*) col vehicles engine_type ;;
    20261119001500_*) tbl package_change_requests ;;
    20261120001600_*) col fuel_requests km_run ;;
    20261127002300_*) tbl fleet_rosters ;;
    20261128002400_*) col vehicle_requests jmp_method ;;
    20261130002600_*) tbl misc_expenses ;;
    20261206003200_*) col timesheet_days shift ;;
    20261207003300_*) tbl roster_settings ;;
    20261208003400_*) col vehicles status_source ;;
    20261209003500_*) col daily_inspections frequency ;;
    20261211003700_*) col timesheet_days allowance_tzs ;;
    20261212003800_*) col leave_plans planned_months ;;
    20261213003900_*) col profiles signature_image ;;
    20261214004000_*) col maintenance_costs date_in ;;
    20261215004100_*) tbl maintenance_work_order_lines ;;
    20261216004200_*) col driver_confirmations employee_id ;;
    20261217004300_*) tbl finance_links ;;
    20261218004400_*) col travel_movements transport_mode ;;
    20261219004500_*) col maintenance_spare_part_lines unit_cost_tzs ;;
    20261220004600_*) tbl timesheet_hidden_roles ;;
    20261221004700_*) tbl travel_travellers ;;
    20261222004800_*) fn "workflow_step_label_for(text,text)" ;;
    20261223004900_*) col inspection_anomalies action_taken ;;
    20261224005000_*) tbl toolbox_topics ;;
    20261225005100_*) col incidents incident_type ;;
    20261226005200_*) tbl incident_response_steps ;;
    20261227005300_*) col vehicles vehicle_type ;;
    20261228005400_*) col incidents crash_subcategory ;;
    20261229005500_*) col drivers vehicle_class ;;
    20261230005600_*) fn "roster_set_shift(uuid,date,text)" ;;
    20261231005700_*) tbl company_shifts ;;
    20270101005800_*) col roles is_developer ;;
    20270102005900_*) fn "incidents_crash_category()" ;;
    20270103006000_*) tbl mandatory_training_courses ;;
    20270104006100_*) col misc_expenses petty_cash_transaction_id ;;
    20270105006200_*) fn "row_access_fast(grant_scope,uuid,uuid,uuid,text,uuid,uuid,uuid,text)" ;;
    20270106006300_*) tbl service_providers ;;
    20270107006400_*) col maintenance_cost_lines parts ;;
    20270108006700_*) tbl training_course_types ;;
    20270108006800_*) tbl vehicle_documents ;;
    20270108007000_*) tbl vehicle_rentals ;;
    20270115007100_*) col leave_categories days_entitled ;;
    20270116007200_*) tbl rental_companies ;;
    # 20270116007300 and 7400 (first chats) have no marker: 7500 drops their tables again.
    20270117007500_*) fn "chat_my_trips(text,text,integer)" ;;
    20270117007600_*) col km_log_trips departed_at ;;
    20270117007700_*) fn "driver_vehicle_choices()" ;;
    20270117007800_*) fn "trip_position_ok(double precision,double precision,numeric)" ;;
    20270117008000_*) fn "purge_old_travel_records()" ;;
    20270117008100_*) col rental_rate_cards km_cost_depreciation_tzs ;;
    20270117008300_*) fn "person_role_label(uuid)" ;;
    20270117008400_*) col profiles attention_session ;;
    20270117008500_*) fn "travel_auto_send(uuid)" ;;
    20270117008600_*) fn "my_pending_step(text,uuid)" ;;
    *) echo "" ;;
  esac
}

names=()
found=()
last=-1
missing_before=""
i=0
for f in supabase/migrations/*.sql; do
  name="$(basename "$f")"
  names+=("$name")
  q="$(marker "$name")"
  if [ -z "$q" ]; then
    found+=("-")
  elif [ "$(echo "$q" | sql -tA)" = "t" ]; then
    found+=("yes")
    last=$i
  else
    found+=("no")
  fi
  i=$((i + 1))
done

for j in "${!names[@]}"; do
  state="${found[$j]}"
  if [ "$j" -le "$last" ]; then
    [ "$state" = "no" ] && missing_before="$missing_before ${names[$j]}"
    echo "applied      ${names[$j]}  (${state/-/no marker})"
  else
    echo "not applied  ${names[$j]}"
  fi
done

if [ -n "$missing_before" ]; then
  echo "Stopped: these look missing although later ones are applied:$missing_before" >&2
  echo "Nothing was changed. Send this output to the developer." >&2
  exit 1
fi
if [ "$last" -lt 0 ]; then
  echo "Nothing found to record."
  exit 1
fi
if [ "$yes" != true ]; then
  echo
  echo "Nothing changed yet. If this looks right, run: bash scripts/record-applied.sh --yes"
  exit 0
fi

{
  echo "create table if not exists public.fms_migrations (name text primary key, applied_at timestamptz not null default now());"
  for j in "${!names[@]}"; do
    [ "$j" -le "$last" ] && echo "insert into public.fms_migrations (name) values ('${names[$j]}') on conflict do nothing;"
  done
} | sql
echo "Recorded $((last + 1)) migrations. Now run: bash scripts/migrate.sh --check, then bash scripts/migrate.sh"
