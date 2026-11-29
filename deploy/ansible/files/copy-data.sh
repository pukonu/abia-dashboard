#!/bin/bash
# Copies every row from the Supabase database (SOURCE_URL, its direct Postgres
# connection) into the RDS database (TARGET_URL), table by table in foreign-key
# order, then checks each table's row count on both sides.
#
# The copy streams through this machine; nothing is written to disk. Only
# columns that exist on both sides are copied. Accounts travel with their
# password hashes: into app_users when the target has it (migration
# 24_app_auth), read from app_users or, on an older source, from auth.users.
# Sessions (app_sessions) are never copied.
#
# Run by push-data.yml. Needs psql. Refuses a target that already holds rows:
# to load again, empty the target database first (drop and recreate its schema).
set -euo pipefail
: "${SOURCE_URL:?Set SOURCE_URL to the Supabase direct connection}"
: "${TARGET_URL:?Set TARGET_URL to the RDS database}"
SRC() { PGCONNECT_TIMEOUT=20 psql "$SOURCE_URL" -v ON_ERROR_STOP=1 -q -At "$@"; }
TGT() { PGCONNECT_TIMEOUT=20 psql "$TARGET_URL" -v ON_ERROR_STOP=1 -q -At "$@"; }

# Parents before children.
ORDER="sectors lgas mdas facility_types facility_properties entities thematic_areas
domains indicators time_periods results result_evidence dashboards dashboard_widgets
sector_facts digest_subscriptions pwa_release_config manage_user_roles manage_user_mdas
manage_user_lgas api_keys indicators_migration_18_backup results_migration_18_backup"

# Everything except the migration history, the one settings row migration 11 seeds,
# and the MCP connector's usage counters (the app writes those itself; they are not copied).
held=$(TGT -c "select coalesce(sum((xpath('/row/c/text()',
          query_to_xml(format('select count(*) as c from public.%I', tablename), false, true, '')))[1]::text::int), 0)
        from pg_tables
       where schemaname = 'public' and tablename not in ('_prisma_migrations', 'pwa_release_config', 'mcp_usage_daily')")
if [ "$held" != "0" ]; then
  echo "Refusing: the target already holds $held rows. Nothing was copied."
  exit 1
fi

copy() { # schema table
  local schema=$1 table=$2 target_cols cols from to
  target_cols=$(TGT -c "select string_agg(quote_ident(column_name), ',' order by ordinal_position)
                          from information_schema.columns where table_schema = '$schema' and table_name = '$table'")
  cols=$(SRC -c "select string_agg(quote_ident(column_name), ',' order by ordinal_position)
                   from information_schema.columns
                  where table_schema = '$schema' and table_name = '$table'
                    and quote_ident(column_name) = any(string_to_array('$target_cols', ','))")
  if [ -z "$cols" ]; then
    printf '  %-36s not in the source, skipped\n' "$schema.$table"
    return 0
  fi
  SRC -c "\\copy (select $cols from $schema.\"$table\") to stdout with (format csv)" \
    | TGT -c "\\copy $schema.\"$table\"($cols) from stdin with (format csv)"
  from=$(SRC -c "select count(*) from $schema.\"$table\"")
  to=$(TGT -c "select count(*) from $schema.\"$table\"")
  printf '  %-36s source %6s  target %6s  %s\n' "$schema.$table" "$from" "$to" "$([ "$from" = "$to" ] && echo ok || echo MISMATCH)"
  [ "$from" = "$to" ]
}

# The live settings row replaces the default one.
TGT -c "delete from public.pwa_release_config"
# Accounts first: roles, assignments and API keys reference them.
has() { # SRC|TGT qualified-table
  "$1" -c "select to_regclass('$2') is not null"
}
if [ "$(has TGT public.app_users)" = "t" ]; then
  if [ "$(has SRC public.app_users)" = "t" ]; then
    copy public app_users
  else
    # Source from before migration 24_app_auth: same ids, same bcrypt hashes.
    SRC -c "\\copy (select id, email, encrypted_password, nullif(raw_user_meta_data->>'full_name', ''), coalesce(created_at, now()), last_sign_in_at from auth.users where email is not null) to stdout with (format csv)" \
      | TGT -c "\\copy public.app_users(id, email, password_hash, full_name, created_at, last_sign_in_at) from stdin with (format csv)"
    from=$(SRC -c "select count(*) from auth.users where email is not null")
    to=$(TGT -c "select count(*) from public.app_users")
    printf '  %-36s source %6s  target %6s  %s\n' "auth.users -> app_users" "$from" "$to" "$([ "$from" = "$to" ] && echo ok || echo MISMATCH)"
    [ "$from" = "$to" ]
  fi
else
  copy auth users
fi
for table in $ORDER; do copy public "$table"; done
echo "all tables copied and counted"
