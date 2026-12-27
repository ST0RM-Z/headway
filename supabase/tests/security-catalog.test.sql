-- Security invariants for the whole public schema, read from the database's own catalog.
-- They hold for every table and function, including ones added later, so a new migration cannot quietly open a door.
\set ON_ERROR_STOP off
set client_min_messages = notice;

create schema t;
create function t.report(name text, ok boolean, info text default '') returns void language plpgsql as $t$
begin raise notice '%: % %', case when ok then 'PASS' else 'FAIL' end, name, coalesce(info, ''); end $t$;
create function t.err(stmt text) returns text language plpgsql as $t$
begin execute stmt; return null; exception when others then return sqlerrm; end $t$;
grant usage on schema t to anon, authenticated;
grant execute on all functions in schema t to anon, authenticated;

do $t$
declare v text;
begin
  -- Every table has row level security on.
  select string_agg(c.relname, ', ') into v from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relrowsecurity;
  perform t.report('catalog: every public table has row level security on', v is null, v);

  -- The anonymous role can only ever add to events and ride_reports. Nothing else, no reading.
  select string_agg(table_name || ':' || privilege_type, ', ') into v from information_schema.role_table_grants
   where table_schema = 'public' and grantee = 'anon' and not (table_name in ('events', 'ride_reports') and privilege_type = 'INSERT');
  perform t.report('catalog: anon holds no table privilege except adding events and ride answers', v is null, v);

  select string_agg(table_name || ':' || privilege_type, ', ') into v from information_schema.role_table_grants
   where table_schema = 'public' and grantee = 'PUBLIC';
  perform t.report('catalog: nothing is granted to the PUBLIC pseudo-role on any table', v is null, v);

  -- Signed-in riders: never TRUNCATE, REFERENCES or TRIGGER; never write to the answer or usage tables.
  select string_agg(table_name || ':' || privilege_type, ', ') into v from information_schema.role_table_grants
   where table_schema = 'public' and grantee = 'authenticated'
     and (privilege_type in ('TRUNCATE', 'REFERENCES', 'TRIGGER') or (table_name in ('events', 'ride_reports') and privilege_type in ('UPDATE', 'DELETE')) or table_name in ('admins', 'rate_limits'));
  perform t.report('catalog: signed-in riders cannot truncate, rewrite history, or touch admins and rate counters', v is null, v);

  -- Policies: none for anon or PUBLIC except the two insert-only ones.
  select string_agg(tablename || '/' || policyname || '/' || cmd, ', ') into v from pg_policies
   where schemaname = 'public' and (roles && array['anon', 'public']::name[]) and not (tablename in ('events', 'ride_reports') and cmd = 'INSERT');
  perform t.report('catalog: no policy lets anon or everyone do anything but add events and answers', v is null, v);

  -- Every privileged function pins its search_path (otherwise a caller can shadow what it uses).
  select string_agg(p.proname, ', ') into v from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.prosecdef and not coalesce(p.proconfig::text ilike '%search_path%', false);
  perform t.report('catalog: every security definer function has a fixed search_path', v is null, v);

  -- The only privileged functions the public can call are the two safe summaries.
  select string_agg(p.proname, ', ') into v from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.prosecdef and has_function_privilege('anon', p.oid, 'execute') and p.proname not in ('bus_position', 'line_summary', 'trip_crowding');
  perform t.report('catalog: anon can call only bus_position, line_summary and trip_crowding among privileged functions', v is null, v);

  -- Internal helpers and triggers are not callable through the API at all.
  select string_agg(p.proname, ', ') into v from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname in ('guard_ping', 'limit_events', 'limit_ride_reports', 'touch_profile', 'bump_rate_limit', 'request_ip_hash')
     and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute'));
  perform t.report('catalog: internal helpers and triggers cannot be called by anon or riders', v is null, v);

  -- Admin functions: signed in only, and each checks is_admin() inside.
  select string_agg(p.proname, ', ') into v from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname like 'admin\_%' and (has_function_privilege('anon', p.oid, 'execute') or not has_function_privilege('authenticated', p.oid, 'execute'));
  perform t.report('catalog: admin functions are for signed-in users only', v is null, v);
  select string_agg(p.proname, ', ') into v from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname like 'admin\_%' and p.proname <> 'is_admin' and pg_get_functiondef(p.oid) not like '%is_admin()%';
  perform t.report('catalog: every admin function checks is_admin() itself', v is null, v);

  -- Personal data: an email column exists only in the admins list.
  select string_agg(table_name || '.' || column_name, ', ') into v from information_schema.columns
   where table_schema = 'public' and column_name ~* 'e_?mail' and table_name <> 'admins';
  perform t.report('catalog: no table stores an email except the owner list', v is null, v);

  -- Exact coordinates: only the rider's own saved places hold them, and live pings never do.
  select string_agg(table_name || '.' || column_name, ', ') into v from information_schema.columns
   where table_schema = 'public' and column_name in ('lat', 'lon', 'latitude', 'longitude') and table_name <> 'saved_places';
  perform t.report('catalog: coordinates are stored only in saved_places', v is null, v);

  -- Views would run with their owner's rights and skip row level security unless they are security invoker.
  select string_agg(c.relname, ', ') into v from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relkind = 'v' and not coalesce(c.reloptions::text ilike '%security_invoker=true%', false);
  perform t.report('catalog: any view is security invoker', v is null, v);
end $t$;

-- The same, by trying it.
set role anon;
do $t$ begin
  perform t.report('try: anon cannot read events', t.err('select * from public.events limit 1') is not null);
  perform t.report('try: anon cannot read ride answers', t.err('select * from public.ride_reports limit 1') is not null);
  perform t.report('try: anon cannot read profiles', t.err('select * from public.profiles limit 1') is not null);
  perform t.report('try: anon cannot read live pings', t.err('select * from public.live_pings limit 1') is not null);
  perform t.report('try: anon cannot read saved places', t.err('select * from public.saved_places limit 1') is not null);
  perform t.report('try: anon cannot read the admin list', t.err('select * from public.admins limit 1') is not null);
  perform t.report('try: anon cannot read the rate counters', t.err('select * from public.rate_limits limit 1') is not null);
  perform t.report('try: anon cannot call an admin function', t.err('select public.admin_analytics(7)') is not null);
  perform t.report('try: anon cannot delete anything', t.err('delete from public.ride_reports') is not null);
end $t$;
reset role;
