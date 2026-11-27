-- 広告の効果測定（設計判断 129）：登録（初めての同意）のときだけ1人1行を記録し、利用開始と有料会員になった時刻を書き足す。
-- 利用者は読めず書けない。審査用アカウントと、来てから30日を過ぎた分は数えない。退会したら結び付きを外し、数は残す
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

-- 利用者：A（はじめて登録する）、B（同意済み。規約の版が上がって同意し直す）、C（審査用アカウント）、
-- D（来てから日が経った）、E（登録のあと利用開始・有料会員になる）、F（記録の前から有料会員）、G（退会する）
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                        raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000', id::uuid, 'authenticated', 'authenticated', email, '', now(),
       '{"provider":"email","providers":["email"]}', '{}', now(), now()
from (values
  ('a7000000-0000-0000-0000-00000000000a', 'attr-a@example.com'),
  ('a7000000-0000-0000-0000-00000000000b', 'attr-b@example.com'),
  ('a7000000-0000-0000-0000-00000000000c', 'attr-c@example.com'),
  ('a7000000-0000-0000-0000-00000000000d', 'attr-d@example.com'),
  ('a7000000-0000-0000-0000-00000000000e', 'attr-e@example.com'),
  ('a7000000-0000-0000-0000-00000000000f', 'attr-f@example.com'),
  ('a7000000-0000-0000-0000-000000000010', 'attr-g@example.com')
) as u(id, email);

update public.profiles set consented_at = now() - interval '200 days', terms_version = '2026-01-01'
where user_id = 'a7000000-0000-0000-0000-00000000000b';
insert into public.review_accounts (user_id, role) values ('a7000000-0000-0000-0000-00000000000c', 'reviewer');

select has_table('public', 'signup_attributions', '広告の来た元の表がある');
select ok(
  (select relrowsecurity from pg_class where oid = 'public.signup_attributions'::regclass),
  'RLS が有効'
);

-- 利用者は、読むことも書くことも、記録の関数を呼ぶこともできない
set local role authenticated;
set local request.jwt.claims to '{"sub":"a7000000-0000-0000-0000-00000000000a","role":"authenticated"}';
select throws_ok($$ select * from public.signup_attributions $$, '42501', null, '利用者は読めない');
select throws_ok(
  $$ insert into public.signup_attributions (user_id, platform, source)
     values ('a7000000-0000-0000-0000-00000000000a', 'web', 'google') $$,
  '42501', null, '利用者は書けない'
);
select throws_ok(
  $$ select public.record_signup_attribution('a7000000-0000-0000-0000-00000000000a', 'web', 'google') $$,
  '42501', null, '利用者は記録の関数を呼べない（呼ぶのは登録の同意の API だけ）'
);
select throws_ok($$ select * from public.admin_signup_attributions() $$, '42501', null,
  '利用者は運営の集計を呼べない');
select throws_ok($$ select * from public.admin_signup_totals() $$, '42501', null,
  '利用者は運営の合計を呼べない');
reset role;

set local role anon;
select throws_ok($$ select * from public.admin_signup_attributions() $$, '42501', null,
  'ログインしていない人も運営の集計を呼べない');
reset role;

-- 登録の同意の API（service role）が記録する
set local role service_role;
select is(
  public.record_signup_attribution('a7000000-0000-0000-0000-00000000000a', 'web', 'google', 'cpc', 'spring',
                                   now() - interval '3 days'),
  true,
  'はじめての同意のときは記録する'
);
select results_eq(
  $$ select platform, source, medium, campaign, landed_at > now() - interval '4 days', activated_at, paid_at
     from public.signup_attributions where user_id = 'a7000000-0000-0000-0000-00000000000a' $$,
  $$ values ('web'::text, 'google'::text, 'cpc'::text, 'spring'::text, true, null::timestamptz, null::timestamptz) $$,
  '来た元・媒体・キャンペーンと来た時刻を残す（利用開始・有料会員はまだ）'
);
select is(
  public.record_signup_attribution('a7000000-0000-0000-0000-00000000000a', 'web', 'x_ads'),
  false,
  '1人1行だけ（あとから別の広告で書き換えない）'
);
select is(
  (select source from public.signup_attributions where user_id = 'a7000000-0000-0000-0000-00000000000a'),
  'google',
  '最初の記録のまま'
);
select is(
  public.record_signup_attribution('a7000000-0000-0000-0000-00000000000b', 'web', 'google'),
  false,
  '同意し直す人（規約の版が上がったとき）は、登録ではないので数えない'
);
select is(
  public.record_signup_attribution('a7000000-0000-0000-0000-00000000000c', 'app', 'google-play', 'organic'),
  false,
  '審査用アカウントは数えない'
);
select is(
  public.record_signup_attribution('a7000000-0000-0000-0000-00000000000d', 'app', 'google-play', 'organic', null,
                                   now() - interval '31 days'),
  false,
  '来てから30日を過ぎていれば数えない（アプリは、アプリを入れた時刻で）'
);
select is(
  public.record_signup_attribution('a7000000-0000-0000-0000-00000000000d', 'app', 'google-play', 'organic', null,
                                   now() + interval '1 day'),
  true,
  '先の時刻（端末の時計のずれ）でも記録する'
);
select ok(
  (select landed_at <= now() from public.signup_attributions
   where user_id = 'a7000000-0000-0000-0000-00000000000d'),
  '先の時刻は、いまに丸める'
);
select throws_ok(
  $$ select public.record_signup_attribution('a7000000-0000-0000-0000-00000000000e', 'web', 'taro@example.com') $$,
  '23514', null,
  '決まった形でない来た元は書けない（英数字と . _ - の64文字まで）'
);
select throws_ok(
  $$ select public.record_signup_attribution('a7000000-0000-0000-0000-00000000000e', 'ios', 'google') $$,
  '23514', null,
  '登録した場所は web と app だけ'
);
reset role;

-- 利用開始（手続きを終え、年齢確認が済んだ）と有料会員になった時刻を書き足す
select public.record_signup_attribution('a7000000-0000-0000-0000-00000000000e', 'web', 'instagram', 'social');
update public.profiles set status = 'active' where user_id = 'a7000000-0000-0000-0000-00000000000e';
select is(
  (select activated_at from public.signup_attributions where user_id = 'a7000000-0000-0000-0000-00000000000e'),
  null,
  '年齢確認が済むまでは、利用開始にしない'
);
update public.profiles set age_verified_at = now() where user_id = 'a7000000-0000-0000-0000-00000000000e';
select isnt(
  (select activated_at from public.signup_attributions where user_id = 'a7000000-0000-0000-0000-00000000000e'),
  null,
  '手続きを終えて年齢確認が済んだら、利用開始の時刻を書く'
);
update public.signup_attributions set activated_at = '2026-01-01T00:00:00Z'
where user_id = 'a7000000-0000-0000-0000-00000000000e';
update public.profiles set status = 'paused' where user_id = 'a7000000-0000-0000-0000-00000000000e';
update public.profiles set status = 'active' where user_id = 'a7000000-0000-0000-0000-00000000000e';
select is(
  (select activated_at from public.signup_attributions where user_id = 'a7000000-0000-0000-0000-00000000000e'),
  '2026-01-01T00:00:00Z'::timestamptz,
  'お休みから戻っても、最初の時刻のまま'
);

insert into public.subscriptions (user_id, customer_id, subscription_id, status, current_period_end)
values ('a7000000-0000-0000-0000-00000000000e', 'cus_attr', 'sub_attr', 'trialing', now() + interval '30 days');
select is(
  (select paid_at from public.signup_attributions where user_id = 'a7000000-0000-0000-0000-00000000000e'),
  null,
  '無料期間（友だち紹介の1か月無料など）は、有料会員として数えない'
);
update public.subscriptions set status = 'active' where user_id = 'a7000000-0000-0000-0000-00000000000e';
select isnt(
  (select paid_at from public.signup_attributions where user_id = 'a7000000-0000-0000-0000-00000000000e'),
  null,
  '支払いが始まったら、有料会員になった時刻を書く'
);

-- 記録の前から利用中・有料会員なら、記録したときに書く
update public.profiles set status = 'active', age_verified_at = now()
where user_id = 'a7000000-0000-0000-0000-00000000000f';
insert into public.subscriptions (user_id, customer_id, subscription_id, status, current_period_end)
values ('a7000000-0000-0000-0000-00000000000f', 'cus_attr_f', 'sub_attr_f', 'active', now() + interval '30 days');
select public.record_signup_attribution('a7000000-0000-0000-0000-00000000000f', 'web', 'instagram', 'social');
select results_eq(
  $$ select activated_at is not null, paid_at is not null from public.signup_attributions
     where user_id = 'a7000000-0000-0000-0000-00000000000f' $$,
  $$ values (true, true) $$,
  '記録の前から利用中・有料会員なら、記録したときに利用開始と有料会員の時刻を書く'
);

-- 運営の画面の集計（service role）
select public.record_signup_attribution('a7000000-0000-0000-0000-000000000010', 'web', 'instagram', 'social');
update public.profiles set consented_at = now()
where user_id in ('a7000000-0000-0000-0000-00000000000a', 'a7000000-0000-0000-0000-00000000000d',
                  'a7000000-0000-0000-0000-00000000000e', 'a7000000-0000-0000-0000-00000000000f',
                  'a7000000-0000-0000-0000-000000000010');
set local role service_role;
select results_eq(
  $$ select platform, source, medium, campaign, registered, activated, paid
     from public.admin_signup_attributions(now() - interval '1 hour')
     where source in ('google', 'google-play', 'instagram') $$,
  $$ values ('web'::text, 'instagram'::text, 'social'::text, null::text, 3, 2, 2),
            ('web'::text, 'google'::text, 'cpc'::text, 'spring'::text, 1, 0, 0),
            ('app'::text, 'google-play'::text, 'organic'::text, null::text, 1, 0, 0) $$,
  '来た元・媒体・キャンペーン・登録した場所ごとに、登録・利用開始・有料会員を数える（多い順、同じ数なら来た元の名前順）'
);
select is(
  (select count(*)::int from public.admin_signup_attributions(now() + interval '1 hour')),
  0,
  '期間より前に登録した人は数えない'
);
select ok(
  (select registered >= 6 and attributed >= 5 from public.admin_signup_totals(now() - interval '1 hour')),
  '期間の登録の合計（規約に同意した人）と、そのうち広告などから来た人を数える'
);
select is(
  (select registered from public.admin_signup_totals(now() + interval '1 hour')),
  0,
  '期間より前に作ったアカウントは合計に入れない'
);
reset role;

-- 退会しても数は残し、利用者との結び付きだけを外す
select is(
  (select count(*) from public.purge_user_data('a7000000-0000-0000-0000-000000000010')) >= 0,
  true,
  '退会の処理が通る'
);
select is(
  (select count(*)::int from public.signup_attributions where user_id = 'a7000000-0000-0000-0000-000000000010'),
  0,
  '退会したら、その人との結び付きを外す'
);
set local role service_role;
select is(
  (select registered from public.admin_signup_attributions(now() - interval '1 hour')
   where source = 'instagram'),
  3,
  '退会しても、広告ごとの登録の数は変わらない'
);
reset role;

select * from finish();
rollback;
