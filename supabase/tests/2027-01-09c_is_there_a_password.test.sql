-- Test for migration 2027-01-09c (has an account a password).
--
-- FOR A LOCAL DATABASE ONLY: it makes up students.
-- One block. It ENDS BY RAISING AN ERROR on purpose, so nothing it wrote is kept:
--     PASSWORD_SET_TEST_OK: <n> checks passed (everything rolled back)
-- Otherwise the error names every check that failed.
do $$
declare
  a uuid := gen_random_uuid(); b uuid := gen_random_uuid(); c uuid := gen_random_uuid(); n uuid := gen_random_uuid();
  ok int := 0; bad text[] := '{}'; r record; v boolean; who text; f text;
begin
  create temp table t_check (name text, got text, want text) on commit drop;
  insert into auth.users (id, encrypted_password) values (a, '$2a$10$abcdefghijklmnopqrstuv'), (b, ''), (c, null);

  for r in select * from (values ('a password', a, 'true'), ('an empty one', b, 'false'), ('none', c, 'false'), ('no such account', n, 'null')) x(name, id, want) loop
    perform set_config('request.jwt.claims', json_build_object('sub', r.id, 'role', 'authenticated')::text, true);
    set local role authenticated;
    v := public.my_password_set();
    reset role;
    insert into t_check values ('himself: ' || r.name, coalesce(v::text, 'null'), r.want);
    set local role service_role;
    v := public.account_password_set(r.id);
    reset role;
    insert into t_check values ('the server: ' || r.name, coalesce(v::text, 'null'), r.want);
  end loop;
  -- Nobody signed in, and the server's key without a student.
  perform set_config('request.jwt.claims', '', true);
  insert into t_check values ('nobody signed in', coalesce(public.my_password_set()::text, 'null'), 'null');

  -- Who may call what.
  for who, f, v in select * from (values
    ('anon', 'public.my_password_set()', false), ('authenticated', 'public.my_password_set()', true), ('service_role', 'public.my_password_set()', false),
    ('anon', 'public.account_password_set(uuid)', false), ('authenticated', 'public.account_password_set(uuid)', false), ('service_role', 'public.account_password_set(uuid)', true)) x loop
    insert into t_check values (who || ' may call ' || f, has_function_privilege(who, f, 'execute')::text, v::text);
  end loop;
  perform set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
  begin
    set local role authenticated;
    perform public.account_password_set(a);
    reset role;
    insert into t_check values ('a student asks about another one', 'answered', 'refused');
  exception when insufficient_privilege then
    insert into t_check values ('a student asks about another one', 'refused', 'refused');
  end;
  insert into t_check select 'fixed search path, yes or no only: ' || p.proname, p.proconfig::text || ' ' || p.prorettype::regtype::text, '{"search_path=\"\""} boolean'
    from pg_proc p where p.oid in ('public.my_password_set()'::regprocedure, 'public.account_password_set(uuid)'::regprocedure);

  for r in select * from t_check loop
    if r.got is not distinct from r.want then ok := ok + 1; else bad := bad || format('%s: got %s, want %s', r.name, r.got, r.want); end if;
  end loop;
  if cardinality(bad) > 0 then raise exception 'PASSWORD_SET_TEST_FAILED: %', array_to_string(bad, '; '); end if;
  raise exception 'PASSWORD_SET_TEST_OK: % checks passed (everything rolled back)', ok;
end $$;
