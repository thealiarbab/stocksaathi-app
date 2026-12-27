-- Report card: "asked Saathi about it" needs the company's code as a word of
-- its own (27 Dec 2026).
--
-- _report_card_signals looked for the code anywhere in a question, so "switch"
-- and "kitchen" counted as asking about ITC, and the Research mark was too high.
-- Now the code has to stand alone: "is itc good?", "ITC?" and "ITC.NS" count.
-- It also read the whole stored row; now only the words of the question.
--
-- Changes this one function only. No saved mark is touched: a card of a past
-- week stays as it was saved, this week's is made again when the student opens
-- the report card. Safe to run twice.

do $$
declare
  def text;
  src text;
begin
  select pg_get_functiondef(p.oid), p.prosrc into def, src
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = '_report_card_signals';
  if def is null then raise exception '_report_card_signals not found'; end if;
  if position('c.body ~* ' in src) > 0 then
    raise notice '_report_card_signals already looks for whole words';
    return;
  end if;
  if md5(src) <> '6337fe761601e4cea33034b43bb1bd0d' then
    raise exception '_report_card_signals is not the version this patch was written for (%).', md5(src);
  end if;
  def := replace(def,
    'c.payload::text as body',
    'coalesce(c.payload ->> ''text'', c.payload::text) as body');
  -- ilike stays in front: it is quick and leaves few rows for the second look.
  -- Signs in a code (M&M, BAJAJ-AUTO) are taken as they are.
  def := replace(def,
    'and c.body ilike ''%'' || b.symbol || ''%''',
    'and c.body ilike ''%'' || b.symbol || ''%''
                  and c.body ~* (''\m'' || regexp_replace(b.symbol, ''([^A-Za-z0-9_])'', ''\\\1'', ''g'') || ''\M'')');
  if position('c.payload ->> ''text''' in def) = 0 or position('c.body ~* ' in def) = 0 then
    raise exception 'patch did not apply cleanly';
  end if;
  execute def;
end $$;

-- As before: only the server, and report_card_signals() for the student's own row.
revoke all on function public._report_card_signals(uuid) from public, anon, authenticated;
grant execute on function public._report_card_signals(uuid) to service_role;
