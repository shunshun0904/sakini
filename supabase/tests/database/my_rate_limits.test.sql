-- ログインした人の回数制限を、本人のトークンで数える（設計判断 152）
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

-- -----------------------------------------------------------------------------
-- 決まり：画面のサーバーが使う名前が、すべてある（apps/web/src/lib/rate-limit.ts の USER_RATE_LIMITS と同じ）
-- -----------------------------------------------------------------------------
select is(
  (select array_agg(name order by name collate "C") from private.rate_limit_rules),
  array['accountDelete', 'ageVerification', 'agentGenerate', 'agentPreview', 'aiReport', 'area',
        'billingCheckout', 'billingPortal', 'block', 'consent', 'deviceReport', 'discover',
        'discoverBonus', 'endMatch', 'feedback', 'googlePlayPurchase', 'location', 'matchingCount',
        'pick', 'proposalRespond', 'pushToken', 'questionnaire', 'report', 'settings',
        'withdrawalChoice'],
  '回数制限の決まりは25個（お問い合わせは IP で数えるので、ここにはない）'
);
select is(
  (select max_count || '/' || window_seconds from private.rate_limit_rules where name = 'location'),
  '30/86400',
  '位置情報の更新は1日30回まで（これまでと同じ）'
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

set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"7e000000-0000-0000-0000-000000000002","role":"authenticated"}', true);
select ok(public.consume_my_rate_limit('accountDelete'), 'ほかの人の回数には影響しない');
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
