-- メッセージのメール通知：知らせる相手の取り出し（15分読んでいない、読むまで次は送らない、設定・ブロック・状態）
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

-- ローカルに残っているデータの影響を受けないよう、このトランザクションの中だけ既存のマッチを閉じる
update public.matches set status = 'closed', closed_at = now() where status = 'active';

-- 利用者：A（受け取る側）、B（送る側）、C（受け取る側、通知はオフ）
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                        raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000', id::uuid, 'authenticated', 'authenticated', email, '', now(),
       '{"provider":"email","providers":["email"]}', '{}', now(), now()
from (values
  ('a1111111-1111-1111-1111-111111111111', 'notify-a@example.com'),
  ('b2222222-2222-2222-2222-222222222222', 'notify-b@example.com'),
  ('c3333333-3333-3333-3333-333333333333', 'notify-c@example.com')
) as u(id, email);

update public.profiles p
set display_name = v.name, status = 'active', email_notifications = v.notify
from (values
  ('a1111111-1111-1111-1111-111111111111', 'ひより', true),
  ('b2222222-2222-2222-2222-222222222222', 'みなと', true),
  ('c3333333-3333-3333-3333-333333333333', 'そら', false)
) as v(id, name, notify)
where p.user_id = v.id::uuid;

-- 本マッチング：A と B、C と B
insert into public.agent_sessions (id, user_a, user_b, engine_name, engine_version, status)
values
  ('5e550001-0000-0000-0000-000000000001', 'a1111111-1111-1111-1111-111111111111',
   'b2222222-2222-2222-2222-222222222222', 'mock', 'test', 'done'),
  ('5e550002-0000-0000-0000-000000000002', 'c3333333-3333-3333-3333-333333333333',
   'b2222222-2222-2222-2222-222222222222', 'mock', 'test', 'done');
insert into public.matches (id, user_a, user_b, session_id)
values
  ('3a7c0001-0000-0000-0000-000000000001', 'a1111111-1111-1111-1111-111111111111',
   'b2222222-2222-2222-2222-222222222222', '5e550001-0000-0000-0000-000000000001'),
  ('3a7c0002-0000-0000-0000-000000000002', 'c3333333-3333-3333-3333-333333333333',
   'b2222222-2222-2222-2222-222222222222', '5e550002-0000-0000-0000-000000000002');

-- B から A へ：20分前（知らせる）と5分前（まだ）、A から B へ：20分前（B に知らせる）
insert into public.messages (match_id, sender_id, body, created_at)
values
  ('3a7c0001-0000-0000-0000-000000000001', 'b2222222-2222-2222-2222-222222222222', 'はじめまして', now() - interval '20 minutes'),
  ('3a7c0001-0000-0000-0000-000000000001', 'b2222222-2222-2222-2222-222222222222', 'よろしくです', now() - interval '5 minutes'),
  ('3a7c0001-0000-0000-0000-000000000001', 'a1111111-1111-1111-1111-111111111111', 'こんにちは', now() - interval '20 minutes'),
  ('3a7c0002-0000-0000-0000-000000000002', 'b2222222-2222-2222-2222-222222222222', 'はじめまして', now() - interval '30 minutes');

-- 利用者からは呼べない
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"a1111111-1111-1111-1111-111111111111","role":"authenticated"}', true);
select throws_ok(
  $$select * from public.claim_message_notifications()$$,
  '42501', null, '利用者は通知の取り出しを呼べない'
);
reset role;

create temp table claimed on commit drop as
select * from public.claim_message_notifications();

select results_eq(
  $$select recipient_id::text, email, recipient_name, counterpart_name, unread_count from claimed
    where match_id = '3a7c0001-0000-0000-0000-000000000001' order by recipient_name$$,
  $$values ('a1111111-1111-1111-1111-111111111111', 'notify-a@example.com', 'ひより', 'みなと', 2),
           ('b2222222-2222-2222-2222-222222222222', 'notify-b@example.com', 'みなと', 'ひより', 1)$$,
  '15分より前のお相手のメッセージを読んでいない両方に知らせる（未読の数は5分前の分も含む）'
);
select is(
  (select count(*)::int from claimed where match_id = '3a7c0002-0000-0000-0000-000000000002'),
  0,
  'メールの通知をオフにした人には送らない'
);
select is(
  (select count(*)::int from public.claim_message_notifications()),
  0,
  '一度知らせたら、読むまで同じお相手のことは知らせない'
);

-- A が読んだ後にまた届いて15分たった：もう一度知らせる
update public.matches
set a_notified_at = now() - interval '60 minutes', a_last_read_at = now() - interval '40 minutes'
where id = '3a7c0001-0000-0000-0000-000000000001';
select results_eq(
  $$select recipient_id::text, unread_count from public.claim_message_notifications()$$,
  $$values ('a1111111-1111-1111-1111-111111111111', 2)$$,
  '読んだ後に届いたメッセージは、また知らせる'
);

-- 送れなかったら記録を戻す（次の回にもう一度送る）
select public.release_message_notification(
  '3a7c0001-0000-0000-0000-000000000001', 'a1111111-1111-1111-1111-111111111111', now()
);
select is(
  (select a_notified_at from public.matches where id = '3a7c0001-0000-0000-0000-000000000001'),
  null,
  '送れなかったときは、知らせた記録を消す'
);
select is(
  (select count(*)::int from public.claim_message_notifications()),
  1,
  '記録を戻した分は、次の回に知らせる'
);

-- ブロックしていたら知らせない
update public.matches set a_notified_at = null where id = '3a7c0001-0000-0000-0000-000000000001';
insert into public.blocks (blocker_id, blocked_id)
values ('a1111111-1111-1111-1111-111111111111', 'b2222222-2222-2222-2222-222222222222');
select is(
  (select count(*)::int from public.claim_message_notifications()),
  0,
  'お互いのどちらかがブロックしていたら知らせない'
);
delete from public.blocks where blocker_id = 'a1111111-1111-1111-1111-111111111111';

-- 利用停止の人と、終わった本マッチングには知らせない
update public.profiles set status = 'banned' where user_id = 'a1111111-1111-1111-1111-111111111111';
select is(
  (select count(*)::int from public.claim_message_notifications()),
  0,
  '利用停止の人には知らせない'
);
update public.profiles set status = 'paused' where user_id = 'a1111111-1111-1111-1111-111111111111';
update public.matches set status = 'closed', closed_at = now() where id = '3a7c0001-0000-0000-0000-000000000001';
select is(
  (select count(*)::int from public.claim_message_notifications()),
  0,
  '終わった本マッチングでは知らせない'
);
update public.matches set status = 'active', closed_at = null where id = '3a7c0001-0000-0000-0000-000000000001';
select is(
  (select count(*)::int from public.claim_message_notifications()),
  1,
  'お休み中の人には知らせる（メッセージはお休み中も届く）'
);

select * from finish();
rollback;
