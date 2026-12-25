-- =============================================================================
-- A shared chat never shows the full name of the student who shared it.
--
-- get_shared_chat() sent profiles.display_name, so everyone with the link could
-- read it. Now it sends the username, and only if the student chose so in the
-- share box (chat_shares.show_username). Every link, old ones too, starts
-- without a name; the choice can be changed later for the same link.
--
-- Undo: run create function get_shared_chat from
-- 2026-10-19c_admin_and_chat_threads.sql again; the column can stay.
-- =============================================================================

alter table public.chat_shares add column if not exists show_username boolean not null default false;

create or replace function public.get_shared_chat(p_id text) returns jsonb
language plpgsql security definer set search_path to 'public'
as $$
declare r public.chat_shares;
begin
  select * into r from public.chat_shares where id = p_id and not revoked;
  if not found then return null; end if;
  update public.chat_shares set views = views + 1 where id = p_id;
  return jsonb_build_object('id', r.id, 'title', r.title, 'messages', r.messages,
    'created_at', r.created_at, 'updated_at', r.updated_at,
    'author', case when r.show_username
      then (select nullif(username, '') from public.profiles where id = r.user_id) end);
end;
$$;
