-- ログインした人の回数制限を、本人のトークンで数える（設計判断 152）
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                        raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000', id::uuid, 'authenticated', 'authenticated', email, '', now(),
       '{"provider":"email","providers":["email"]}', '{}', now(), now()
from (values
  ('7e000000-0000-0000-0000-000000000001', 'my-limit-1@example.com'),
  ('7e000000-0000-0000-0000-000000000002', 'my-limit-2@example.com')
) as u(id, email);
-- 上限に当たった人の数は全員の分を数えるので、ほかのテスト（E2E など）が残した行は、このテストの中だけ消す
delete from private.rate_limit_denials;

-- -----------------------------------------------------------------------------
-- 決まり：画面のサーバーが使う名前が、すべてある（apps/web/src/lib/rate-limit.ts の USER_RATE_LIMITS と同じ）
-- -----------------------------------------------------------------------------
select is(
  (select array_agg(name order by name collate "C") from private.rate_limit_rules),
  array['accountDelete', 'acquaintance', 'ageVerification', 'agentCreate', 'agentGenerate', 'agentPreview', 'aiChat',
        'aiReport', 'area', 'billingCheckout', 'billingEmail', 'billingPortal', 'block', 'consent', 'deviceReport', 'discover',
        'discoverBonus', 'discoverHide', 'endMatch', 'feedback', 'googlePlayPurchase', 'location', 'matchingCount',
        'messagePush', 'pick', 'proposalRespond', 'pushToken', 'questionnaire', 'report', 'settings',
        'unblock', 'voiceRequest', 'withdrawalChoice'],
  '回数制限の決まりは33個（お問い合わせは IP で数えるので、ここにはない）'
);
select is(
  (select max_count || '/' || window_seconds from private.rate_limit_rules where name = 'messagePush'),
  '30/60',
  '送ったメッセージをすぐ知らせる API は、メッセージの送信と同じ1分に30回まで（設計判断 178）'
);
select is(
  (select max_count || '/' || window_seconds from private.rate_limit_rules where name = 'location'),
  '30/86400',
  '位置情報の更新は1日30回まで（これまでと同じ）'
);
select is(
  (select array_agg(name || '=' || max_count || '/' || window_seconds order by name)
   from private.rate_limit_rules where name in ('agentCreate', 'agentGenerate', 'agentPreview')),
  array['agentCreate=10/3600', 'agentGenerate=3/86400', 'agentPreview=3/86400'],
  'あなたのAIのすぐの作り直しとサンプル会話は、24時間に3回まで（設計判断 153）'
);

-- -----------------------------------------------------------------------------
-- 本人の回数だけを数える
-- -----------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"7e000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
select ok(public.consume_my_rate_limit('accountDelete'), '1回目は通る');
select ok(public.consume_my_rate_limit('accountDelete'), '2回目は通る');
select ok(public.consume_my_rate_limit('accountDelete'), '3回目は通る');
select ok(public.consume_my_rate_limit('accountDelete'), '4回目は通る');
select ok(public.consume_my_rate_limit('accountDelete'), '5回目は通る');
select ok(not public.consume_my_rate_limit('accountDelete'), '6回目は決まりの上限（1時間に5回）で止まる');
select ok(not public.consume_my_rate_limit('accountDelete'), '7回目も止まる');
select ok(public.consume_my_rate_limit('report'), 'ほかの名前は別に数える');
select throws_ok(
  $$ select public.consume_my_rate_limit('nosuchlimit') $$,
  '22023', null,
  '決まりにない名前は数えない（行を際限なく増やせない）'
);
select throws_ok(
  $$ select * from private.rate_limit_rules $$,
  '42501', null,
  '利用者は決まりを読めない・変えられない'
);
select throws_ok(
  $$ select public.consume_rate_limit('accountDelete:7e000000-0000-0000-0000-000000000002', 10000, 604800) $$,
  '42501', null,
  '利用者は、名前と上限を自分で決める関数（consume_rate_limit）を呼べない'
);
reset role;

select is(
  (select count(*)::int from private.rate_limit_events
   where key = 'accountDelete:7e000000-0000-0000-0000-000000000001'),
  5,
  '数える名前は「名前:本人の ID」（これまでと同じなので、切り替えても回数を引き継ぐ）'
);

-- 上限に当たった人は、1日1行だけ残す（何度当たっても1。設計判断 153）
select is(
  (select count(*)::int from private.rate_limit_denials
   where name = 'accountDelete' and user_id = '7e000000-0000-0000-0000-000000000001'
     and denied_on = (now() at time zone 'Asia/Tokyo')::date),
  1,
  '上限に当たった人を、その日に1行だけ残す'
);
select is(
  (select count(*)::int from private.rate_limit_denials where name = 'report'),
  0,
  '上限の中なら残さない'
);
select results_eq(
  $$ select name, users, user_days from public.admin_rate_limit_denials(30) $$,
  $$ values ('accountDelete'::text, 1, 1) $$,
  '運営の画面に、上限に当たった人の数を出す'
);

set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"7e000000-0000-0000-0000-000000000002","role":"authenticated"}', true);
select ok(public.consume_my_rate_limit('accountDelete'), 'ほかの人の回数には影響しない');
select throws_ok(
  $$ select * from public.admin_rate_limit_denials(30) $$,
  '42501', null,
  '利用者は、上限に当たった人の数を読めない（運営の画面のサーバーだけ）'
);
reset role;

-- -----------------------------------------------------------------------------
-- ログインしていない人は呼べない
-- -----------------------------------------------------------------------------
set local role anon;
select throws_ok(
  $$ select public.consume_my_rate_limit('contact') $$,
  '42501', null,
  'ログインしていない人は呼べない'
);
reset role;

-- 退会した直後で、期限の切れていないトークン（利用者の行がない）でも、上限に当たって落ちない
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"7e000000-0000-0000-0000-000000000009","role":"authenticated"}', true);
select ok(public.consume_my_rate_limit('agentGenerate'), '退会した直後のトークン：1回目は通る');
select ok(public.consume_my_rate_limit('agentGenerate'), '2回目は通る');
select ok(public.consume_my_rate_limit('agentGenerate'), '3回目は通る');
select ok(not public.consume_my_rate_limit('agentGenerate'), '4回目は止まる（エラーにならない）');
reset role;
select is(
  (select count(*)::int from private.rate_limit_denials
   where user_id = '7e000000-0000-0000-0000-000000000009'),
  0,
  '利用者の行がないときは、上限に当たった記録を残さない'
);

-- 退会すると、上限に当たった記録も消える
delete from auth.users where id = '7e000000-0000-0000-0000-000000000001';
select is(
  (select count(*)::int from private.rate_limit_denials
   where user_id = '7e000000-0000-0000-0000-000000000001'),
  0,
  '退会すると、上限に当たった記録も消える'
);

set local role authenticated;
select set_config('request.jwt.claims', '{"role":"authenticated"}', true);
select throws_ok(
  $$ select public.consume_my_rate_limit('accountDelete') $$,
  '42501', null,
  '利用者の ID のないトークンでは数えない'
);
reset role;

select * from finish();
rollback;
