-- search_public_profiles returned students' school to any signed-in account
-- (13 Dec 2026 audit). No page or function calls it. Undo:
--   grant execute on function public.search_public_profiles(text) to authenticated;
revoke execute on function public.search_public_profiles(text) from public, anon, authenticated;
