-- アプリのプッシュ通知（設計判断 102）：宛先の登録・移し替え・上限・削除、送る宛先、未読のメッセージのお知らせ、
-- 利用者から読めないこと、退会で消えること
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

-- ローカルに残っているデータの影響を受けないよう、このトランザクションの中だけ既存のマッチを閉じる
update public.matches set status = 'closed', closed_at = now() where status = 'active';

-- 利用者：A（メールもプッシュもオン）、B（送る側）、C（メールはオフ・プッシュはオン）、D（どちらもオフ）
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                        raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000', id::uuid, 'authenticated', 'authenticated', email, '', now(),
       '{"provider":"email","providers":["email"]}', '{}', now(), now()
from (values
  ('9a000001-0000-0000-0000-000000000001', 'push-a@example.com'),
  ('9a000002-0000-0000-0000-000000000002', 'push-b@example.com'),
  ('9a000003-0000-0000-0000-000000000003', 'push-c@example.com'),
  ('9a000004-0000-0000-0000-000000000004', 'push-d@example.com')
) as u(id, email);

update public.profiles p
set display_name = v.name, status = 'active', email_notifications = v.email, push_notifications = v.push
from (values
  ('9a000001-0000-0000-0000-000000000001', 'あおい', true, true),
  ('9a000002-0000-0000-0000-000000000002', 'かなた', true, true),
  ('9a000003-0000-0000-0000-000000000003', 'しずく', false, true),
  ('9a000004-0000-0000-0000-000000000004', 'はるき', false, false)
) as v(id, name, email, push)
where p.user_id = v.id::uuid;

select public.register_push_token('9a000001-0000-0000-0000-000000000001', 'ExponentPushToken[aaaa]', 'android');
select public.register_push_token('9a000003-0000-0000-0000-000000000003', 'ExponentPushToken[cccc]', 'android');
select public.register_push_token('9a000004-0000-0000-0000-000000000004', 'ExponentPushToken[dddd]', 'android');

-- -----------------------------------------------------------------------------
-- 未読のメッセージのお知らせ
-- -----------------------------------------------------------------------------
insert into public.agent_sessions (id, user_a, user_b, engine_name, engine_version, status)
select ('9a5e000' || n || '-0000-0000-0000-000000000000')::uuid, u::uuid,
       '9a000002-0000-0000-0000-000000000002', 'mock', 'test', 'done'
from (values (1, '9a000001-0000-0000-0000-000000000001'), (3, '9a000003-0000-0000-0000-000000000003'),
             (4, '9a000004-0000-0000-0000-000000000004')) as v(n, u);
insert into public.matches (id, user_a, user_b, session_id)
select ('9a3a000' || n || '-0000-0000-0000-000000000000')::uuid, u::uuid,
       '9a000002-0000-0000-0000-000000000002', ('9a5e000' || n || '-0000-0000-0000-000000000000')::uuid
from (values (1, '9a000001-0000-0000-0000-000000000001'), (3, '9a000003-0000-0000-0000-000000000003'),
             (4, '9a000004-0000-0000-0000-000000000004')) as v(n, u);
insert into public.messages (match_id, sender_id, body, created_at)
select ('9a3a000' || n || '-0000-0000-0000-000000000000')::uuid, '9a000002-0000-0000-0000-000000000002',
       'はじめまして', now() - interval '30 minutes'
from (values (1), (3), (4)) as v(n);

select results_eq(
  $$select recipient_id, email_enabled, push_tokens from public.claim_message_notifications()$$,
  $$values ('9a000001-0000-0000-0000-000000000001'::uuid, true, '{}'::text[])$$,
  '前の版と同じ呼び方では、メールの通知をオンにしている人だけを返す（プッシュの宛先は返さない）'
);

update public.matches set a_notified_at = null where user_b = '9a000002-0000-0000-0000-000000000002';
select results_eq(
  $$select recipient_id, email_enabled, push_tokens
    from public.claim_message_notifications(p_include_push => true)
    order by recipient_id$$,
  $$values ('9a000001-0000-0000-0000-000000000001'::uuid, true, array['ExponentPushToken[aaaa]']),
           ('9a000003-0000-0000-0000-000000000003'::uuid, false, array['ExponentPushToken[cccc]'])$$,
  'プッシュ通知も使うときは、メールを止めていてもプッシュの宛先がある人に知らせる（どちらもオフの人には知らせない）'
);

-- -----------------------------------------------------------------------------
-- 送る宛先（AIマッチングのお知らせ）
-- -----------------------------------------------------------------------------
select results_eq(
  $$select user_id, token from public.list_push_targets(array[
      '9a000001-0000-0000-0000-000000000001', '9a000003-0000-0000-0000-000000000003',
      '9a000004-0000-0000-0000-000000000004']::uuid[])$$,
  $$values ('9a000001-0000-0000-0000-000000000001'::uuid, 'ExponentPushToken[aaaa]'),
           ('9a000003-0000-0000-0000-000000000003'::uuid, 'ExponentPushToken[cccc]')$$,
  'プッシュ通知を止めた人の端末には送らない'
);
update public.profiles set status = 'banned' where user_id = '9a000003-0000-0000-0000-000000000003';
select is(
  (select count(*)::int from public.list_push_targets(array['9a000003-0000-0000-0000-000000000003']::uuid[])),
  0,
  '利用停止の人には送らない'
);
update public.profiles set status = 'active' where user_id = '9a000003-0000-0000-0000-000000000003';

-- -----------------------------------------------------------------------------
-- 登録・移し替え・上限・削除
-- -----------------------------------------------------------------------------
select public.register_push_token('9a000001-0000-0000-0000-000000000001', 'ExponentPushToken[cccc]', 'android');
select is(
  (select user_id from public.push_tokens where token = 'ExponentPushToken[cccc]'),
  '9a000001-0000-0000-0000-000000000001'::uuid,
  '同じ端末で別のアカウントにログインし直したら、宛先をその人に移す'
);

select public.register_push_token('9a000004-0000-0000-0000-000000000004', 'ExponentPushToken[d' || n || ']', 'android')
from generate_series(1, 11) as n;
select is(
  (select count(*)::int from public.push_tokens where user_id = '9a000004-0000-0000-0000-000000000004'),
  10,
  '1人の端末は10台まで（古いものから消す）'
);

select public.unregister_push_token('9a000003-0000-0000-0000-000000000003', 'ExponentPushToken[aaaa]');
select is(
  (select count(*)::int from public.push_tokens where token = 'ExponentPushToken[aaaa]'),
  1,
  'ほかの人の宛先は消せない'
);
select public.unregister_push_token('9a000001-0000-0000-0000-000000000001', 'ExponentPushToken[aaaa]');
select is(
  (select count(*)::int from public.push_tokens where token = 'ExponentPushToken[aaaa]'),
  0,
  'ログアウトした端末の宛先を消す'
);

select is(
  public.delete_push_tokens(array['ExponentPushToken[cccc]', 'ExponentPushToken[nothing]']),
  1,
  '届かなくなった宛先を消す（ない宛先は数えない）'
);

-- iPhone の Web の宛先（設計判断 252）：長い宛先も入り、端末の種類と宛先の形が合うときだけ登録できる
select lives_ok(
  $$select public.register_push_token('9a000003-0000-0000-0000-000000000003',
      'webpush:' || repeat('a', 500), 'web')$$,
  'iPhone の Web の宛先を登録できる'
);
select ok(
  'webpush:' || repeat('a', 500) in (
    select token from public.list_push_targets(array['9a000003-0000-0000-0000-000000000003']::uuid[])),
  '通知を送る宛先に、iPhone の Web の宛先が入る'
);
select throws_ok(
  $$select public.register_push_token('9a000003-0000-0000-0000-000000000003', 'webpush:' || repeat('b', 50), 'ios')$$,
  '23514', null, 'Web の宛先を、アプリの宛先として登録できない'
);
select throws_ok(
  $$select public.register_push_token('9a000003-0000-0000-0000-000000000003', 'ExponentPushToken[web]', 'web')$$,
  '23514', null, 'アプリの宛先を、Web の宛先として登録できない'
);
select throws_ok(
  $$select public.register_push_token('9a000003-0000-0000-0000-000000000003', 'webpush:' || repeat('c', 1000), 'web')$$,
  '23514', null, '1000字を超える宛先は登録できない'
);

-- -----------------------------------------------------------------------------
-- 利用者から：宛先は読めず、関数も呼べない。プッシュ通知のオン・オフは自分で変えられる
-- -----------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"9a000004-0000-0000-0000-000000000004","role":"authenticated"}', true);
select throws_ok($$select * from public.push_tokens$$, '42501', null, '利用者は宛先を読めない');
select throws_ok(
  $$select public.register_push_token('9a000004-0000-0000-0000-000000000004', 'ExponentPushToken[xxxx]', 'android')$$,
  '42501', null, '利用者は登録の関数を直接呼べない（API が本人を確かめて呼ぶ）'
);
select lives_ok(
  $$update public.profiles set push_notifications = true where user_id = '9a000004-0000-0000-0000-000000000004'$$,
  '本人はプッシュ通知のオン・オフを変えられる'
);
reset role;
select is(
  (select push_notifications from public.profiles where user_id = '9a000004-0000-0000-0000-000000000004'),
  true,
  '変えた設定が残る'
);

-- -----------------------------------------------------------------------------
-- 退会で消える
-- -----------------------------------------------------------------------------
select lives_ok(
  $$select * from public.purge_user_data('9a000004-0000-0000-0000-000000000004')$$,
  '退会の処理'
);
select is(
  (select count(*)::int from public.push_tokens where user_id = '9a000004-0000-0000-0000-000000000004'),
  0,
  '退会すると、プッシュ通知の宛先も消える'
);

select * from finish();
rollback;
