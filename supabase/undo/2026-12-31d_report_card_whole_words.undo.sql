-- Undo of 2026-12-31d_report_card_whole_words.sql: "switch" counts as asking
-- about ITC again. Saved marks are not touched. Safe to run twice.

do $$
declare
  def text;
  src text;
begin
  select pg_get_functiondef(p.oid), p.prosrc into def, src
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = '_report_card_signals';
  if md5(src) = '6337fe761601e4cea33034b43bb1bd0d' then
    raise notice '_report_card_signals is the old version already';
    return;
  end if;
  def := replace(def, 'coalesce(c.payload ->> ''text'', c.payload::text) as body', 'c.payload::text as body');
  def := replace(def, '
                  and c.body ~* (''\m'' || regexp_replace(b.symbol, ''([^A-Za-z0-9_])'', ''\\\1'', ''g'') || ''\M'')', '');
  execute def;
  select p.prosrc into src from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = '_report_card_signals';
  if md5(src) <> '6337fe761601e4cea33034b43bb1bd0d' then
    raise exception 'this does not give the old version back (%): somebody changed the function since', md5(src);
  end if;
end $$;

revoke all on function public._report_card_signals(uuid) from public, anon, authenticated;
grant execute on function public._report_card_signals(uuid) to service_role;
