#!/usr/bin/env bash
# Runs the database tests on a throwaway local Postgres (needs the Postgres server binaries installed).
#   scripts/test-sql.sh             schema.sql + every migration + each tests/*.test.sql (fresh database per file)
#   scripts/test-sql.sh --baseline  schema.sql + tests only (shows what the migration fixes)
set -u
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
BIN="$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)"
[ -n "$BIN" ] || { echo "No Postgres server binaries found (looked in /usr/lib/postgresql)."; exit 2; }
DIR=/tmp/headway-pg; PORT=55432
as_pg() { if [ "$(id -u)" = 0 ]; then runuser -u postgres -- "$@"; else "$@"; fi; }
if [ ! -d "$DIR/data" ]; then
  rm -rf "$DIR"; mkdir -p "$DIR"; [ "$(id -u)" = 0 ] && chown postgres "$DIR"
  as_pg "$BIN/initdb" -D "$DIR/data" -U postgres -A trust >/dev/null 2>&1 || { echo "initdb failed"; exit 2; }
fi
as_pg "$BIN/pg_isready" -h "$DIR" -p $PORT >/dev/null 2>&1 || as_pg "$BIN/pg_ctl" -D "$DIR/data" -o "-p $PORT -k $DIR" -l "$DIR/log" -w start >/dev/null 2>&1
PSQL="psql -h $DIR -p $PORT -U postgres -q"
export PGOPTIONS='-c client_min_messages=warning'
TOTAL_P=0; TOTAL_F=0
for TEST in "$ROOT"/supabase/tests/*.test.sql; do
  $PSQL -d postgres -c "drop database if exists hw_test" -c "create database hw_test" >/dev/null 2>&1 || { echo "could not create the test database"; exit 2; }
  # The roles are cluster-wide; ignore "already exists" on later runs.
  $PSQL -d hw_test -f "$ROOT/supabase/tests/stubs.sql" >/dev/null 2>&1
  $PSQL -d hw_test -v ON_ERROR_STOP=1 -f "$ROOT/supabase/schema.sql" || { echo "schema.sql failed"; exit 2; }
  if [ "${1:-}" != "--baseline" ]; then
    for f in "$ROOT"/supabase/migrations/*.sql; do
      $PSQL -d hw_test -v ON_ERROR_STOP=1 -f "$f" || { echo "migration failed: $f"; exit 2; }
    done
  fi
  echo "== $(basename "$TEST")"
  OUT="$(PGOPTIONS='-c client_min_messages=notice' $PSQL -d hw_test -f "$TEST" 2>&1)"
  echo "$OUT" | grep -E "^(psql:.*)?(NOTICE:  )?(PASS|FAIL)" | sed -E 's/^psql:[^ ]+ NOTICE:  //; s/^NOTICE:  //'
  echo "$OUT" | grep -E "ERROR" | grep -v "FAIL" | head -5
  TOTAL_P=$((TOTAL_P + $(echo "$OUT" | grep -c "PASS:"))); TOTAL_F=$((TOTAL_F + $(echo "$OUT" | grep -c "FAIL:")))
done
echo "---- $TOTAL_P passed, $TOTAL_F failed"
[ "$TOTAL_F" = 0 ] && [ "$TOTAL_P" -gt 0 ]
