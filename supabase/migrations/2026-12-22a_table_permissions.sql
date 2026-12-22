-- Table permissions kept to what the site uses. Applied 22 Dec 2026.
set local lock_timeout = '3s';

-- A student edits only the profile fields the app has a form for
-- (accounts.js updateProfile, settings.js saveEmailPref). A new editable
-- field needs a grant here as well.
revoke update on public.profiles from anon, authenticated;
grant update (display_name, school, class_code, city, age, risk_profile, avatar_color,
              heard_from, heard_from_detail, onboarded, order_emails, recap_emails, updated_at)
  on public.profiles to authenticated;

-- Saved AI answers are read and written by the server, through /api/ai.
revoke all on public.ai_response_cache from anon, authenticated;

-- Prices are for Indian listings: a plain symbol, or X.BO for BSE.
alter table public.quote_cache
  add constraint quote_cache_indian_symbol check (position('.' in symbol) = 0 or symbol like '%.BO') not valid;

-- Read by the server only.
revoke all on public.admin_funnel_cache, public.admin_stats_cache, public.web_visitor_accounts from anon, authenticated;
