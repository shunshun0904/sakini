-- 利用状況の推移（設計判断 91）：その日の数を残す（同じ日は上書き）と、週ごとの推移。審査用アカウントは数えない
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

-- 基準の時刻：2026-12-09（水）12時（日本時間）。今週は 12/7（月）から、前の週は 11/30 から
select set_config('test.now', '2026-12-09 12:00:00+09', true);

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                        raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000', id::uuid, 'authenticated', 'authenticated', email, '', now(),
       '{"provider":"email","providers":["email"]}', '{}', now(), now()
from (values
  ('7a000001-0000-0000-0000-000000000001', 'trend-a@example.com'),
  ('7a000002-0000-0000-0000-000000000002', 'trend-b@example.com'),
  ('7a000003-0000-0000-0000-000000000003', 'trend-c@example.com'),
  ('7a000004-0000-0000-0000-000000000004', 'trend-review@example.com')
) as u(id, email);

-- 登録日と年齢確認の日：A・B は今週（B は年齢確認も今週）、C は前の週に登録して今週は確認だけ。
-- 審査用アカウントは今週に登録・確認したが数えない
update public.profiles p
set created_at = v.created::timestamptz, age_verified_at = v.verified::timestamptz, status = 'active'
from (values
  ('7a000001-0000-0000-0000-000000000001', '2026-12-07 09:00:00+09', null),
  ('7a000002-0000-0000-0000-000000000002', '2026-12-08 23:30:00+09', '2026-12-09 10:00:00+09'),
  ('7a000003-0000-0000-0000-000000000003', '2026-12-06 23:59:00+09', '2026-12-07 00:10:00+09'),
  ('7a000004-0000-0000-0000-000000000004', '2026-12-07 10:00:00+09', '2026-12-07 11:00:00+09')
) as v(id, created, verified)
where p.user_id = v.id::uuid;
insert into public.review_accounts (user_id, role) values ('7a000004-0000-0000-0000-000000000004', 'reviewer');

-- AIマッチング：A と B の組（提案は2件）と、B と審査用アカウントの組（数えない）
-- （3・4番目の会話は、提案のない本マッチングのため。AIマッチングには数えない）
insert into public.agent_sessions (id, user_a, user_b, engine_name, engine_version, status, created_at)
values
  ('7a5e0001-0000-0000-0000-000000000001', '7a000001-0000-0000-0000-000000000001',
   '7a000002-0000-0000-0000-000000000002', 'mock', 'test', 'done', '2026-12-08 21:00:00+09'),
  ('7a5e0002-0000-0000-0000-000000000002', '7a000002-0000-0000-0000-000000000002',
   '7a000004-0000-0000-0000-000000000004', 'mock', 'test', 'done', '2026-12-08 21:00:00+09'),
  ('7a5e0003-0000-0000-0000-000000000003', '7a000001-0000-0000-0000-000000000001',
   '7a000003-0000-0000-0000-000000000003', 'mock', 'test', 'done', '2026-12-07 21:00:00+09'),
  ('7a5e0004-0000-0000-0000-000000000004', '7a000002-0000-0000-0000-000000000002',
   '7a000003-0000-0000-0000-000000000003', 'mock', 'test', 'done', '2026-11-30 21:00:00+09');
insert into public.proposals (session_id, user_id, counterpart_id, status, expires_at, created_at)
values
  ('7a5e0001-0000-0000-0000-000000000001', '7a000001-0000-0000-0000-000000000001',
   '7a000002-0000-0000-0000-000000000002', 'accepted', '2026-12-11 21:00:00+09', '2026-12-08 21:30:00+09'),
  ('7a5e0001-0000-0000-0000-000000000001', '7a000002-0000-0000-0000-000000000002',
   '7a000001-0000-0000-0000-000000000001', 'accepted', '2026-12-11 21:00:00+09', '2026-12-08 21:30:00+09'),
  ('7a5e0002-0000-0000-0000-000000000002', '7a000002-0000-0000-0000-000000000002',
   '7a000004-0000-0000-0000-000000000004', 'pending', '2026-12-11 21:00:00+09', '2026-12-08 21:30:00+09');

-- 本マッチング：今週に2件（1件だけメッセージがある）。前の週に1件
insert into public.matches (id, user_a, user_b, session_id, created_at)
values
  ('7a4c0001-0000-0000-0000-000000000001', '7a000001-0000-0000-0000-000000000001',
   '7a000002-0000-0000-0000-000000000002', '7a5e0001-0000-0000-0000-000000000001', '2026-12-09 08:00:00+09'),
  ('7a4c0002-0000-0000-0000-000000000002', '7a000001-0000-0000-0000-000000000001',
   '7a000003-0000-0000-0000-000000000003', '7a5e0003-0000-0000-0000-000000000003', '2026-12-08 08:00:00+09'),
  ('7a4c0003-0000-0000-0000-000000000003', '7a000002-0000-0000-0000-000000000002',
   '7a000003-0000-0000-0000-000000000003', '7a5e0004-0000-0000-0000-000000000004', '2026-12-01 08:00:00+09');
insert into public.messages (match_id, sender_id, body)
values ('7a4c0001-0000-0000-0000-000000000001', '7a000001-0000-0000-0000-000000000001', 'はじめまして');

-- 有料会員：B は今週に申し込み、C は前の週に申し込み。審査用アカウントは数えない
insert into public.subscriptions (user_id, provider, subscription_id, status, created_at)
values
  ('7a000002-0000-0000-0000-000000000002', 'stripe', 'sub_trend_b', 'active', '2026-12-08 12:00:00+09'),
  ('7a000003-0000-0000-0000-000000000003', 'stripe', 'sub_trend_c', 'trialing', '2026-12-02 12:00:00+09'),
  ('7a000004-0000-0000-0000-000000000004', 'stripe', 'sub_trend_r', 'active', '2026-12-08 12:00:00+09');

-- -----------------------------------------------------------------------------
-- その日の数
-- -----------------------------------------------------------------------------
create temp table expected_paid on commit drop as
select count(*)::integer as n from public.subscriptions s
where s.status in ('active', 'trialing', 'past_due')
  and s.user_id not in (select user_id from public.review_accounts);

select is(
  (select day from public.record_daily_counts(current_setting('test.now')::timestamptz)),
  '2026-12-09'::date,
  'その日（日本時間）の数を残す'
);
select is(
  (select paid_members from public.daily_counts where day = '2026-12-09'),
  (select n from expected_paid),
  '有料会員は、定期購読が active・trialing・past_due の人（審査用アカウントを除く）'
);
update public.subscriptions set status = 'canceled' where user_id = '7a000003-0000-0000-0000-000000000003';
select public.record_daily_counts(current_setting('test.now')::timestamptz + interval '1 hour');
select is(
  (select count(*)::integer from public.daily_counts where day = '2026-12-09'),
  1,
  '同じ日はもう一度数えても1行（上書き）'
);
select is(
  (select paid_members from public.daily_counts where day = '2026-12-09'),
  (select n - 1 from expected_paid),
  'その日の最後に数えた値が残る（解約した人は数えない）'
);

-- -----------------------------------------------------------------------------
-- 週ごとの推移
-- -----------------------------------------------------------------------------
select results_eq(
  $$select week_start, registered, age_verified, ai_matches, matches, matches_messaged, new_paid
    from public.admin_weekly_trends(2, current_setting('test.now')::timestamptz)$$,
  $$values ('2026-12-07'::date, 2, 2, 1, 2, 1, 1),
            ('2026-11-30'::date, 1, 0, 0, 1, 0, 1)$$,
  '週ごとに、新規登録・年齢確認・AIマッチング（組）・本マッチング・メッセージの開始・新しい有料会員を数える（審査用アカウントを除く）'
);
select is(
  (select array_agg(paid_members order by week_start desc)
   from public.admin_weekly_trends(2, current_setting('test.now')::timestamptz)),
  array[(select n - 1 from expected_paid), null]::integer[],
  '有料会員は、その週の最後に残した数（残していない週は空）'
);
select is(
  (select count(*)::integer from public.admin_weekly_trends(100, current_setting('test.now')::timestamptz)),
  26,
  '週の数は26までにする'
);

-- -----------------------------------------------------------------------------
-- 権限：運営の画面（service role）だけが使う
-- -----------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims to '{"sub":"7a000001-0000-0000-0000-000000000001","role":"authenticated"}';
select throws_ok($$select * from public.admin_weekly_trends()$$, '42501', null, '利用者は推移を読めない');
select throws_ok($$select * from public.record_daily_counts()$$, '42501', null, '利用者は数を残せない');
select throws_ok($$select * from public.daily_counts$$, '42501', null, '利用者は日ごとの数を読めない');
reset role;

select * from finish();
rollback;
