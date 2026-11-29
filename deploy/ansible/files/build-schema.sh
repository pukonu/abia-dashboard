#!/bin/bash
# Builds the dashboard schema on an EMPTY Postgres database (TARGET_URL):
# the stand-in auth schema, then every Prisma migration in numeric order,
# each recorded in _prisma_migrations with the checksum of the file in the repo
# so `prisma migrate deploy` continues from there.
#
# Prisma alone cannot do this: it sorts migration folders as text (10_ before
# 5_), and the early migrations expect Supabase's auth schema.
#
# The four phone-capture policies in migration 18 are created for PUBLIC, not
# the Supabase role "authenticated": they can never pass here (auth.uid() is
# null) and the table owner is not subject to them. Migration 24_app_auth then
# drops every policy, row level security and the stand-in auth schema: the
# webapp is the only client and checks writes itself.
#
# Run by push-data.yml. Needs psql. Refuses a database that already has tables.
set -euo pipefail
: "${TARGET_URL:?Set TARGET_URL to the RDS database}"
HERE="$(cd "$(dirname "$0")" && pwd)"
MIGRATIONS="$(cd "$HERE/../../../prisma/migrations" && pwd)"
Q() { psql "$TARGET_URL" -v ON_ERROR_STOP=1 -q -At "$@"; }

tables=$(Q -c "select count(*) from information_schema.tables where table_schema = 'public'")
if [ "$tables" != "0" ]; then
  echo "Refusing: the target database already has $tables tables in public."
  exit 1
fi

echo "bootstrap"
Q -f "$HERE/bootstrap.sql"
Q -c 'create table if not exists "_prisma_migrations" (
        "id" varchar(36) primary key not null, "checksum" varchar(64) not null,
        "finished_at" timestamptz, "migration_name" varchar(255) not null, "logs" text,
        "rolled_back_at" timestamptz, "started_at" timestamptz not null default now(),
        "applied_steps_count" integer not null default 0)'

for name in $(ls "$MIGRATIONS" | grep -E '^[0-9]+_' | sort -n -t_ -k1,1); do
  file="$MIGRATIONS/$name/migration.sql"
  checksum=$(shasum -a 256 "$file" | cut -d' ' -f1)
  printf '  %s ... ' "$name"
  sed -E 's/ to authenticated$/ to public/' "$file" | Q -f - >/dev/null 2>&1 || {
    echo "FAILED"; sed -E 's/ to authenticated$/ to public/' "$file" | Q -f -; exit 1;
  }
  Q -c "insert into \"_prisma_migrations\" (id, checksum, finished_at, migration_name, applied_steps_count)
        values (gen_random_uuid()::text, '$checksum', now(), '$name', 1)"
  echo "done"
done

Q -c "select count(*) || ' tables in public' from information_schema.tables where table_schema = 'public'"
