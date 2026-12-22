-- ログインを乗っ取られたときに居座れない：パスワード・メールアドレスの変更・全端末のログアウト（設計判断 238）
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                        raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000', id::uuid, 'authenticated', 'authenticated', email, 'hash-at-signup', now(),
       '{"provider":"email","providers":["email"]}', '{}', now(), now()
from (values ('a2380000-0000-0000-0000-000000000001', 'login-guard-member@example.com'),
             ('a2380000-0000-0000-0000-000000000002', 'login-guard-reviewer@example.com'),
             ('a2380000-0000-0000-0000-000000000003', 'login-guard-counterpart@example.com'),
             ('a2380000-0000-0000-0000-000000000004', null)) as u(id, email);
insert into public.review_accounts (user_id, role) values
  ('a2380000-0000-0000-0000-000000000002', 'reviewer'),
  ('a2380000-0000-0000-0000-000000000003', 'counterpart');

-- 1. パスワード
select is((select count(*)::int from auth.users where id::text like 'a2380000-%' and coalesce(encrypted_password, '') <> ''),
  0, '登録のときに付いたパスワードは残らない（登録はできる）');
select throws_ok(
  $$update auth.users set encrypted_password = 'x' where id = 'a2380000-0000-0000-0000-000000000001'$$,
  '42501', 'password_not_allowed', '利用者は、後からパスワードを付けられない');
select throws_ok(
  $$update auth.users set encrypted_password = 'x' where id = 'a2380000-0000-0000-0000-000000000003'$$,
  '42501', 'password_not_allowed', '審査用の架空のお相手も付けられない');
select lives_ok(
  $$update auth.users set encrypted_password = 'x' where id = 'a2380000-0000-0000-0000-000000000002'$$,
  '審査用アカウントは付けられる');
select lives_ok(
  $$update auth.users set encrypted_password = '' where id = 'a2380000-0000-0000-0000-000000000002'$$,
  'パスワードを消すことはできる（退会など）');

-- 2. メールアドレスの変更
insert into auth.sessions (id, user_id, created_at, updated_at) values
  ('a2380000-0000-0000-0001-000000000001', 'a2380000-0000-0000-0000-000000000001', now() - interval '16 minutes', now());
select throws_ok(
  $$update auth.users set email_change = 'other@example.com', email_change_token_new = 't1'
    where id = 'a2380000-0000-0000-0000-000000000001'$$,
  '42501', 'recent_login_required', 'ログインから15分を過ぎると、メールアドレスを変えられない（続けて使っていても）');
insert into auth.sessions (id, user_id, created_at, updated_at) values
  ('a2380000-0000-0000-0001-000000000002', 'a2380000-0000-0000-0000-000000000001', now() - interval '14 minutes', now());
select lives_ok(
  $$update auth.users set email_change = 'other@example.com', email_change_token_new = 't1'
    where id = 'a2380000-0000-0000-0000-000000000001'$$,
  '15分以内にログインしていれば、変更を申し込める');
delete from auth.sessions where id = 'a2380000-0000-0000-0001-000000000002';
select throws_ok(
  $$update auth.users set email_change_token_new = 't2' where id = 'a2380000-0000-0000-0000-000000000001'$$,
  '42501', 'recent_login_required', '同じアドレスへの送り直しも、15分以内のログインが要る');
select lives_ok(
  $$update auth.users set email = 'other@example.com', email_change = '', email_change_token_new = ''
    where id = 'a2380000-0000-0000-0000-000000000001'$$,
  '届いたメールで確かめるときは、ログインの時刻を問わない（別の端末で開いてもよい）');
select lives_ok(
  $$update auth.users set email_change = 'first@example.com', email_change_token_new = 't3'
    where id = 'a2380000-0000-0000-0000-000000000004'$$,
  'メールアドレスのまだない人の登録は、ログインの時刻を問わない');

-- 3. 本人が見る・切る
insert into public.push_tokens (token, user_id, platform) values
  ('ExponentPushToken[guard-1]', 'a2380000-0000-0000-0000-000000000001', 'android'),
  ('ExponentPushToken[guard-2]', 'a2380000-0000-0000-0000-000000000002', 'android');
insert into auth.sessions (id, user_id, created_at, updated_at) values
  ('a2380000-0000-0000-0001-000000000003', 'a2380000-0000-0000-0000-000000000002', now(), now());

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"a2380000-0000-0000-0000-000000000001","role":"authenticated"}', true);
select is(public.has_recent_login(), false, '古いログインだけなら false');
select lives_ok('select public.sign_out_all_devices()', '本人が、すべての端末からログアウトできる');
select set_config('request.jwt.claims', '{"sub":"a2380000-0000-0000-0000-000000000002","role":"authenticated"}', true);
select is(public.has_recent_login(), true, '15分以内のログインがあれば true');
reset role;

select results_eq(
  $$select user_id from auth.sessions where user_id::text like 'a2380000-%'$$,
  $$values ('a2380000-0000-0000-0000-000000000002'::uuid)$$, '切れるのは本人のログインだけ');
select results_eq(
  $$select user_id from public.push_tokens where token like 'ExponentPushToken[guard-%'$$,
  $$values ('a2380000-0000-0000-0000-000000000002'::uuid)$$, '消えるのは本人のプッシュ通知の宛先だけ');

set local role anon;
select throws_ok('select public.sign_out_all_devices()', '42501', null, 'ログインしていない人は呼べない');
reset role;

select * from finish();
rollback;
