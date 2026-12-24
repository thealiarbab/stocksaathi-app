-- The daily note "Your stocks today" knew weekends only. On the holiday of
-- 24 Nov 2026 it went out with the numbers of the day before.
-- Official NSE dates only, the same list as js/data/nseCalendar.js.
create table if not exists public.nse_holidays (
  day date primary key,
  name text not null
);
alter table public.nse_holidays enable row level security;
revoke all on public.nse_holidays from public, anon, authenticated;

insert into public.nse_holidays (day, name) values
  ('2026-01-15', 'Municipal Corporation Election (Maharashtra)'),
  ('2026-01-26', 'Republic Day'),
  ('2026-02-15', 'Mahashivratri'),
  ('2026-03-03', 'Holi'),
  ('2026-03-21', 'Id-Ul-Fitr (Ramadan Eid)'),
  ('2026-03-26', 'Shri Ram Navami'),
  ('2026-03-31', 'Shri Mahavir Jayanti'),
  ('2026-04-03', 'Good Friday'),
  ('2026-04-14', 'Dr. Baba Saheb Ambedkar Jayanti'),
  ('2026-05-01', 'Maharashtra Day'),
  ('2026-05-28', 'Bakri Id'),
  ('2026-06-26', 'Muharram'),
  ('2026-08-15', 'Independence Day'),
  ('2026-09-14', 'Ganesh Chaturthi'),
  ('2026-10-02', 'Mahatma Gandhi Jayanti'),
  ('2026-10-20', 'Dussehra'),
  ('2026-11-08', 'Diwali Laxmi Pujan'),
  ('2026-11-10', 'Diwali-Balipratipada'),
  ('2026-11-24', 'Prakash Gurpurb Sri Guru Nanak Dev'),
  ('2026-12-25', 'Christmas')
on conflict (day) do update set name = excluded.name;

-- One check after the weekend check; the rest of the function stays as it is.
do $do$
declare
  old_def text := pg_get_functiondef('public.send_daily_recap(boolean)'::regprocedure);
  mark text := E'''skipped'', ''weekend'');\n  END IF;\n';
  extra text := E'  IF EXISTS (SELECT 1 FROM public.nse_holidays h WHERE h.day = d) THEN\n    RETURN jsonb_build_object(''ok'', true, ''skipped'', ''holiday'');\n  END IF;\n';
begin
  if md5(old_def) <> '0b211ee97e6fade6b296f02b75a47b61' then
    raise exception 'send_daily_recap is not the version this was written for';
  end if;
  if (length(old_def) - length(replace(old_def, mark, ''))) <> length(mark) then
    raise exception 'weekend check not found once';
  end if;
  execute replace(old_def, mark, mark || extra);
end
$do$;
