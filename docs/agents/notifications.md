# Notifications, user notices, the "How did you hear" card

Notes for coding agents. If this file and the code disagree, the code wins: fix this file.

Read before touching: `js/features/notifications.js`, `js/components/bell.js`, `js/components/noticeModal.js`, `js/components/heardPopup.js`, `supabase/functions/push-dispatch`.

Status of the "How did you hear" card, checked against the database: `heard_settings.popup_mode = 'live'` and `backfill_mode = 'live'` (the owner switched both on).

## Notifications (bell + web push; every signed-in user since 19 Oct)

- Inbox: `public.notifications`, written ONLY by the database: trigger on
  `limit_orders` (non-MF fill) and a mirror of every `user_notices` insert
  except `whats_new` (migration `2026-10-19f`). Client: `js/features/notifications.js`
  (Realtime + `mark_notifications_read`), bell `js/components/bell.js`.
- Push: `push_subscriptions` (via `save_push_subscription`), Edge Function
  `supabase/functions/push-dispatch` (WebCrypto RFC 8291/8292, no npm). A
  new row pokes it through `_push_poke` (pg_net, bearer = Vault
  `push_hook_secret`). Keys come from Vault via `admin_push_config()`
  (service_role); VAPID public key is in notifications.js. 22:00-07:00 IST
  pushes are `deferred`; cron `notify-morning` flushes them at 07:05 IST.
- Push goes off at logout and comes back at that account's next login in the
  same browser, with the same categories and no new permission prompt
  (`pausePush` / `resumePush`; owner's order, shared school computers). "Log
  out everywhere" switches off every device of the account. A new way to sign
  out must go through `logoutAccount()`.
- The words of a row are those of the moment it was written. The order email
  (`handlers/fill-email.py`) adds what changed since: a split, a new name; an
  order that went with a reset is not mailed (`test-fill-email.py`).
- Migration `2027-01-09a`: a notice with `payload.orders` of kind `order_expiring`
  or `order_expired` gets its line in the bell from that list (`_order_notice_words`).
- To notify a user from SQL: insert into `public.notifications` (category
  orders/account/coach/achievements). Push follows automatically.

## User notices

`public.user_notices` + `ack_notice()` RPC + `js/components/noticeModal.js`
deliver a one-off personal message to specific users on next login. RLS scopes
reads/updates to `auth.uid()`; only the service role inserts. Used for the
order-backfill apology. Grants are `authenticated: SELECT, UPDATE` only —
do not let Supabase's default grants hand `anon` TRUNCATE, which bypasses RLS.
A notice of kind `order_refund` opens `js/components/priceRefund.js` (loaded only
then). Its button calls `claim_price_refund()`, which takes no arguments and books
the caller's own open rows of `price_refunds` once. `/portfolio?refund=open` shows
the message again; the inbox line uses that address.

## "How did you hear" card
- `js/components/heardPopup.js`: required one-tap card on the `.term-pop` sheet (chips, no Esc/backdrop close, "Don't remember" is the way out). Values are `profiles.heard_from` (23, constraint in `2026-11-22b_heard_from_popup.sql`; the original 8 keep their spelling). "Other" adds optional `heard_from_detail` (60 chars, cleaned in `save_heard_from()` and by a check constraint).
- `heard_config()` decides per caller: `popup` (card instead of the onboarding dropdown), `backfill` (one-time ask on /portfolio: onboarded, no answer, never asked, any signup date since 23 Nov (was last 14 days); `heard_backfill_shown_at` + localStorage `ss.heard.backfill.v2`, set only after the card has been on screen 4 s: a deploy reload right after opening used to lose the card and mark it asked, 123 of the first 302), `debug` (`is_admin()` only).
- Switches: `heard_settings.popup_mode` / `backfill_mode` = off | admin_only | live, on /a → "Heard from" tab (`op=admin-heard`, `op=admin-heard-set`). Never set popup_mode to live without the owner's yes.
- Admin preview: `?heard_debug=1` (or `=backfill`) on any page; `heardDebug.js` loads only when the server says debug. Dry run is on by default (events get `props.debug = true`, nothing saved).
- Events: `click heard_from:<value>` (same as the old dropdown), kind `heard` for `heard_popup:shown|more|other_text`.
