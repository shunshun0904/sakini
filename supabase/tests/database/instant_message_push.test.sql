-- 新着メッセージのすぐのプッシュ通知（設計判断 178）：送った本人の送ったばかりのメッセージだけ、読むまでに1回だけ、
-- 設定・状態・ブロックを守る、届けられなければ戻す、10分ごとのジョブと重ねない、利用者から呼べず読めない
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

-- ローカルに残っているデータの影響を受けないよう、このトランザクションの中だけ既存のマッチを閉じる
update public.matches set status = 'closed', closed_at = now() where status = 'active';

-- 利用者：A（メールもプッシュもオン）、B（送る側）、C（プッシュはオフ）、D（メールはオフ・プッシュはオン）
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                        raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000', id::uuid, 'authenticated', 'authenticated', email, '', now(),
       '{"provider":"email","providers":["email"]}', '{}', now(), now()
from (values
  ('9b000001-0000-0000-0000-000000000001', 'instant-a@example.com'),
  ('9b000002-0000-0000-0000-000000000002', 'instant-b@example.com'),
  ('9b000003-0000-0000-0000-000000000003', 'instant-c@example.com'),
  ('9b000004-0000-0000-0000-000000000004', 'instant-d@example.com')
) as u(id, email);

update public.profiles p
set display_name = v.name, status = 'active', email_notifications = v.email, push_notifications = v.push
from (values
  ('9b000001-0000-0000-0000-000000000001', 'あおい', true, true),
  ('9b000002-0000-0000-0000-000000000002', 'かなた', true, true),
  ('9b000003-0000-0000-0000-000000000003', 'しずく', true, false),
  ('9b000004-0000-0000-0000-000000000004', 'はるき', false, true)
) as v(id, name, email, push)
where p.user_id = v.id::uuid;

select public.register_push_token('9b000001-0000-0000-0000-000000000001', 'ExponentPushToken[ip-aaaa]', 'android');
select public.register_push_token('9b000003-0000-0000-0000-000000000003', 'ExponentPushToken[ip-cccc]', 'android');
select public.register_push_token('9b000004-0000-0000-0000-000000000004', 'ExponentPushToken[ip-dddd]', 'android');

-- 本マッチング：A と B（1）、C と B（3）、D と B（4）。B が送る
insert into public.agent_sessions (id, user_a, user_b, engine_name, engine_version, status)
select ('9b5e000' || n || '-0000-0000-0000-000000000000')::uuid, u::uuid,
       '9b000002-0000-0000-0000-000000000002', 'mock', 'test', 'done'
from (values (1, '9b000001-0000-0000-0000-000000000001'), (3, '9b000003-0000-0000-0000-000000000003'),
             (4, '9b000004-0000-0000-0000-000000000004')) as v(n, u);
insert into public.matches (id, user_a, user_b, session_id)
select ('9b3a000' || n || '-0000-0000-0000-000000000000')::uuid, u::uuid,
       '9b000002-0000-0000-0000-000000000002', ('9b5e000' || n || '-0000-0000-0000-000000000000')::uuid
from (values (1, '9b000001-0000-0000-0000-000000000001'), (3, '9b000003-0000-0000-0000-000000000003'),
             (4, '9b000004-0000-0000-0000-000000000004')) as v(n, u);

insert into public.messages (id, match_id, sender_id, body, created_at)
values
  ('9be00001-0000-0000-0000-000000000001', '9b3a0001-0000-0000-0000-000000000000',
   '9b000002-0000-0000-0000-000000000002', 'はじめまして', now() - interval '3 minutes'),
  ('9be00002-0000-0000-0000-000000000002', '9b3a0001-0000-0000-0000-000000000000',
   '9b000002-0000-0000-0000-000000000002', 'よろしくです', now() - interval '1 minute');

-- -----------------------------------------------------------------------------
-- 利用者からは呼べず、送った記録も読めない
-- -----------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"9b000002-0000-0000-0000-000000000002","role":"authenticated"}', true);
select throws_ok(
  $$select * from public.claim_message_push('9b000002-0000-0000-0000-000000000002', '9be00001-0000-0000-0000-000000000001')$$,
  '42501', null, '利用者はすぐの通知の関数を直接呼べない（API が送った本人を確かめて呼ぶ）'
);
select throws_ok(
  $$select public.release_message_push('9b3a0001-0000-0000-0000-000000000000', '9b000001-0000-0000-0000-000000000001', now())$$,
  '42501', null, '利用者は記録を戻す関数を呼べない'
);
select throws_ok(
  $$select * from private.message_pushes$$,
  '42501', null, '利用者はプッシュ通知を送った記録を読めない（お相手の通知の設定が分からないように）'
);
reset role;

-- -----------------------------------------------------------------------------
-- 送ったばかりのメッセージを、読むまでに1回だけ知らせる
-- -----------------------------------------------------------------------------
select results_eq(
  $$select recipient_id, counterpart_name, unread_count, push_tokens
    from public.claim_message_push('9b000002-0000-0000-0000-000000000002', '9be00001-0000-0000-0000-000000000001')$$,
  $$values ('9b000001-0000-0000-0000-000000000001'::uuid, 'かなた', 2, array['ExponentPushToken[ip-aaaa]'])$$,
  '送ったばかりのメッセージを、お相手の端末へすぐ知らせる（送った人の名前と、お相手の未読の数）'
);
select is(
  (select count(*)::int from public.claim_message_push('9b000002-0000-0000-0000-000000000002', '9be00001-0000-0000-0000-000000000001')),
  0,
  '同じメッセージで呼び直しても、二度は知らせない'
);
select is(
  (select count(*)::int from public.claim_message_push('9b000002-0000-0000-0000-000000000002', '9be00002-0000-0000-0000-000000000002')),
  0,
  '読むまで、同じお相手の次のメッセージは知らせない'
);
select is(
  (select count(*)::int from public.claim_message_push('9b000001-0000-0000-0000-000000000001', '9be00002-0000-0000-0000-000000000002')),
  0,
  '送った本人のメッセージでなければ知らせない'
);

-- 知らせた後に読み、その後にまた届いた：もう一度知らせる（未読は読んだ後の分だけ）
update private.message_pushes set pushed_at = now() - interval '3 minutes'
where match_id = '9b3a0001-0000-0000-0000-000000000000';
update public.matches set a_last_read_at = now() - interval '2 minutes'
where id = '9b3a0001-0000-0000-0000-000000000000';
select results_eq(
  $$select recipient_id, unread_count
    from public.claim_message_push('9b000002-0000-0000-0000-000000000002', '9be00002-0000-0000-0000-000000000002')$$,
  $$values ('9b000001-0000-0000-0000-000000000001'::uuid, 1)$$,
  '読んだ後に届いたメッセージは、また知らせる'
);

-- もう読んだメッセージは知らせない
update private.message_pushes set pushed_at = now() - interval '3 minutes'
where match_id = '9b3a0001-0000-0000-0000-000000000000';
update public.matches set a_last_read_at = now()
where id = '9b3a0001-0000-0000-0000-000000000000';
select is(
  (select count(*)::int from public.claim_message_push('9b000002-0000-0000-0000-000000000002', '9be00002-0000-0000-0000-000000000002')),
  0,
  'お相手がもう読んだメッセージは知らせない'
);

-- 古いメッセージは知らせない
delete from private.message_pushes where match_id = '9b3a0001-0000-0000-0000-000000000000';
update public.matches set a_last_read_at = now() - interval '20 minutes'
where id = '9b3a0001-0000-0000-0000-000000000000';
insert into public.messages (id, match_id, sender_id, body, created_at)
values ('9be00003-0000-0000-0000-000000000003', '9b3a0001-0000-0000-0000-000000000000',
        '9b000002-0000-0000-0000-000000000002', '少し前に送った分', now() - interval '11 minutes');
select is(
  (select count(*)::int from public.claim_message_push('9b000002-0000-0000-0000-000000000002', '9be00003-0000-0000-0000-000000000003')),
  0,
  '送ってから10分より後に呼ばれても知らせない（あとから通知を出させない）'
);

-- -----------------------------------------------------------------------------
-- 届けられなかったら記録を戻す
-- -----------------------------------------------------------------------------
select is(
  (select count(*)::int from public.claim_message_push('9b000002-0000-0000-0000-000000000002', '9be00002-0000-0000-0000-000000000002')),
  1,
  '読んでいないお相手には知らせる'
);
select public.release_message_push(
  '9b3a0001-0000-0000-0000-000000000000', '9b000001-0000-0000-0000-000000000001', now() - interval '1 hour'
);
select is(
  (select count(*)::int from private.message_pushes where match_id = '9b3a0001-0000-0000-0000-000000000000'),
  1,
  '時刻の違う記録は戻さない（あとで送った分を消さない）'
);
select public.release_message_push(
  '9b3a0001-0000-0000-0000-000000000000', '9b000001-0000-0000-0000-000000000001', now()
);
select is(
  (select count(*)::int from private.message_pushes where match_id = '9b3a0001-0000-0000-0000-000000000000'),
  0,
  '届けられなかったときは、送った記録を消す'
);
select is(
  (select count(*)::int from public.claim_message_push('9b000002-0000-0000-0000-000000000002', '9be00002-0000-0000-0000-000000000002')),
  1,
  '記録を戻した分は、もう一度知らせられる'
);

-- -----------------------------------------------------------------------------
-- 設定・状態・ブロック
-- -----------------------------------------------------------------------------
insert into public.messages (id, match_id, sender_id, body, created_at)
values
  ('9be00004-0000-0000-0000-000000000004', '9b3a0003-0000-0000-0000-000000000000',
   '9b000002-0000-0000-0000-000000000002', 'はじめまして', now() - interval '1 minute'),
  ('9be00005-0000-0000-0000-000000000005', '9b3a0004-0000-0000-0000-000000000000',
   '9b000002-0000-0000-0000-000000000002', 'はじめまして', now() - interval '1 minute');
select is(
  (select count(*)::int from public.claim_message_push('9b000002-0000-0000-0000-000000000002', '9be00004-0000-0000-0000-000000000004')),
  0,
  'プッシュ通知を止めた人には知らせない'
);

insert into public.blocks (blocker_id, blocked_id)
values ('9b000004-0000-0000-0000-000000000004', '9b000002-0000-0000-0000-000000000002');
select is(
  (select count(*)::int from public.claim_message_push('9b000002-0000-0000-0000-000000000002', '9be00005-0000-0000-0000-000000000005')),
  0,
  'お互いのどちらかがブロックしていたら知らせない'
);
delete from public.blocks where blocker_id = '9b000004-0000-0000-0000-000000000004';

update public.profiles set status = 'banned' where user_id = '9b000004-0000-0000-0000-000000000004';
select is(
  (select count(*)::int from public.claim_message_push('9b000002-0000-0000-0000-000000000002', '9be00005-0000-0000-0000-000000000005')),
  0,
  '利用停止の人には知らせない'
);
update public.profiles set status = 'paused' where user_id = '9b000004-0000-0000-0000-000000000004';

update public.matches set status = 'closed', closed_at = now() where id = '9b3a0004-0000-0000-0000-000000000000';
select is(
  (select count(*)::int from public.claim_message_push('9b000002-0000-0000-0000-000000000002', '9be00005-0000-0000-0000-000000000005')),
  0,
  '終わった本マッチングでは知らせない'
);
update public.matches set status = 'active', closed_at = null where id = '9b3a0004-0000-0000-0000-000000000000';

delete from public.push_tokens where user_id = '9b000004-0000-0000-0000-000000000004';
select is(
  (select count(*)::int from public.claim_message_push('9b000002-0000-0000-0000-000000000002', '9be00005-0000-0000-0000-000000000005')),
  0,
  '端末を登録していない人には知らせない（記録も付けない）'
);
select public.register_push_token('9b000004-0000-0000-0000-000000000004', 'ExponentPushToken[ip-dddd]', 'android');
select results_eq(
  $$select recipient_id, push_tokens
    from public.claim_message_push('9b000002-0000-0000-0000-000000000002', '9be00005-0000-0000-0000-000000000005')$$,
  $$values ('9b000004-0000-0000-0000-000000000004'::uuid, array['ExponentPushToken[ip-dddd]'])$$,
  'お休み中の人には知らせる（メッセージはお休み中も届く）'
);

-- -----------------------------------------------------------------------------
-- 10分ごとのジョブ：すぐの通知とプッシュ通知を重ねない（メールは今のまま15分後）
--   いま：A と D は、すぐの通知で知らせたあと読んでいない。15分より前の未読も足す
-- -----------------------------------------------------------------------------
insert into public.messages (match_id, sender_id, body, created_at)
values
  ('9b3a0001-0000-0000-0000-000000000000', '9b000002-0000-0000-0000-000000000002', '前の版のアプリから', now() - interval '19 minutes'),
  ('9b3a0004-0000-0000-0000-000000000000', '9b000002-0000-0000-0000-000000000002', '前の版のアプリから', now() - interval '19 minutes');
select results_eq(
  $$select recipient_id, email_enabled, push_tokens
    from public.claim_message_notifications(p_include_push => true)
    order by recipient_id$$,
  $$values ('9b000001-0000-0000-0000-000000000001'::uuid, true, '{}'::text[])$$,
  'すぐの通知で知らせた人には、ジョブはプッシュ通知を重ねずメールだけを送る（メールを止めた人は取り出さない）'
);

-- A が読んだ後、前の版のアプリから届いた（すぐの通知はない）：ジョブがメールとプッシュ通知を送り、記録する
update private.message_pushes set pushed_at = now() - interval '30 minutes'
where match_id = '9b3a0001-0000-0000-0000-000000000000';
update public.matches set a_last_read_at = now() - interval '18 minutes', a_notified_at = null
where id = '9b3a0001-0000-0000-0000-000000000000';
insert into public.messages (match_id, sender_id, body, created_at)
values ('9b3a0001-0000-0000-0000-000000000000', '9b000002-0000-0000-0000-000000000002', '前の版のアプリから', now() - interval '16 minutes');
select results_eq(
  $$select recipient_id, email_enabled, push_tokens
    from public.claim_message_notifications(p_include_push => true)$$,
  $$values ('9b000001-0000-0000-0000-000000000001'::uuid, true, array['ExponentPushToken[ip-aaaa]'])$$,
  'すぐの通知で知らせていなければ、ジョブがメールとプッシュ通知を送る'
);
select is(
  (select pushed_at from private.message_pushes where match_id = '9b3a0001-0000-0000-0000-000000000000'),
  now(),
  'ジョブが送ったプッシュ通知も記録する'
);
select is(
  (select count(*)::int from public.claim_message_push('9b000002-0000-0000-0000-000000000002', '9be00002-0000-0000-0000-000000000002')),
  0,
  'ジョブが送った後は、読むまですぐの通知も送らない'
);

-- ジョブが届けられなかった：知らせた記録と、同じときに付けたプッシュ通知の記録を戻す（すぐの通知の記録は戻さない）
update private.message_pushes set pushed_at = now() - interval '1 minute'
where match_id = '9b3a0004-0000-0000-0000-000000000000';
select public.release_message_notification(
  '9b3a0001-0000-0000-0000-000000000000', '9b000001-0000-0000-0000-000000000001', now()
);
select public.release_message_notification(
  '9b3a0004-0000-0000-0000-000000000000', '9b000004-0000-0000-0000-000000000004', now()
);
select is(
  (select count(*)::int from private.message_pushes where match_id = '9b3a0001-0000-0000-0000-000000000000'),
  0,
  'ジョブが届けられなかったときは、同じときに付けたプッシュ通知の記録も戻す'
);
select is(
  (select a_notified_at from public.matches where id = '9b3a0001-0000-0000-0000-000000000000'),
  null,
  '知らせた記録も戻す'
);
select is(
  (select count(*)::int from private.message_pushes where match_id = '9b3a0004-0000-0000-0000-000000000000'),
  1,
  'すぐの通知の記録（時刻が違う）は戻さない'
);

-- 前の版のジョブ（プッシュ通知を送らない呼び方）は、メールだけを送り、プッシュ通知の記録を付けない
select results_eq(
  $$select recipient_id, push_tokens from public.claim_message_notifications()$$,
  $$values ('9b000001-0000-0000-0000-000000000001'::uuid, '{}'::text[])$$,
  '前の版のジョブはメールだけを送る'
);
select is(
  (select count(*)::int from private.message_pushes where match_id = '9b3a0001-0000-0000-0000-000000000000'),
  0,
  'プッシュ通知を送らない呼び方では、記録を付けない'
);

select * from finish();
rollback;
