-- 友だち紹介：招待コード、コードを使う、紹介の成立と特典、月の上限、退会、行単位のアクセス制御
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

-- 利用者：W（女性・紹介する人）、M（男性・招待される人）、F（女性・招待される人）、V（男性・年齢確認済み）
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                        raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000', id::uuid, 'authenticated', 'authenticated', email, '', now(),
       '{"provider":"email","providers":["email"]}', '{}', now(), now()
from (values
  ('c1000000-0000-0000-0000-000000000001', 'w@example.com'),
  ('c2000000-0000-0000-0000-000000000002', 'm@example.com'),
  ('c3000000-0000-0000-0000-000000000003', 'f@example.com'),
  ('c4000000-0000-0000-0000-000000000004', 'v@example.com')
) as u(id, email);

update public.profiles p
set display_name = v.name, gender = v.gender::public.gender, prefecture = '13',
    status = v.status::public.profile_status,
    age_verified_at = case when v.verified then now() end
from (values
  ('c1000000-0000-0000-0000-000000000001', 'わか', 'female', 'active', true),
  ('c2000000-0000-0000-0000-000000000002', 'まさ', 'male', 'onboarding', false),
  ('c3000000-0000-0000-0000-000000000003', 'ふみ', 'female', 'onboarding', false),
  ('c4000000-0000-0000-0000-000000000004', 'ゆう', 'male', 'active', true)
) as v(id, name, gender, status, verified)
where p.user_id = v.id::uuid;

-- -----------------------------------------------------------------------------
-- 招待コード
-- -----------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims to '{"sub":"c1000000-0000-0000-0000-000000000001","role":"authenticated"}';
select matches(public.my_referral_code(), '^[A-HJ-NP-Z2-9]{8}$', '招待コードは8文字（I・O・0・1 を使わない）');
select is(public.my_referral_code(), (select code from public.referral_codes), '2回目は同じコードを返す');
select is((select count(*) from public.referral_codes), 1::bigint, '自分のコードは読める');
select throws_ok(
  $$ insert into public.referral_codes (user_id, code)
     values ('c1000000-0000-0000-0000-000000000001', 'ABCDEFGH') $$,
  '42501', null, '招待コードは直接は書けない'
);
reset role;

-- 以降のテストで使うため、W のコードをこのトランザクションの設定値に入れておく
select set_config('test.w_code', code, true) from public.referral_codes
where user_id = 'c1000000-0000-0000-0000-000000000001';

set local role anon;
select is(public.referral_code_is_valid(current_setting('test.w_code')), true, '未ログインでも、コードが使えるかは分かる');
select is(public.referral_code_is_valid(lower(current_setting('test.w_code'))), true, '小文字で入れても使える');
select is(public.referral_code_is_valid('ZZZZZZZZ'), false, 'ないコードは使えない');
reset role;

-- -----------------------------------------------------------------------------
-- コードを使う
-- -----------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims to '{"sub":"c1000000-0000-0000-0000-000000000001","role":"authenticated"}';
select is(public.claim_referral(current_setting('test.w_code')), 'too_late', '年齢確認の後は、招待コードを使えない');
reset role;

set local role authenticated;
set local request.jwt.claims to '{"sub":"c2000000-0000-0000-0000-000000000002","role":"authenticated"}';
select is(public.claim_referral('ZZZZZZZZ'), 'invalid', 'ないコードは invalid');
select is(public.claim_referral(current_setting('test.w_code')), 'claimed', '招待コードを使える');
select is(public.claim_referral(current_setting('test.w_code')), 'already', '2回目は already');
select is((select count(*) from public.referrals), 1::bigint, '招待された人は自分の紹介を読める');
select throws_ok(
  $$ update public.referrals set status = 'qualified' $$,
  '42501', null, '紹介の状態は書き換えられない'
);
reset role;

-- 自分のコードは使えない
set local role authenticated;
set local request.jwt.claims to '{"sub":"c3000000-0000-0000-0000-000000000003","role":"authenticated"}';
select lives_ok($$ select public.my_referral_code() $$, 'F も自分のコードを作れる');
select is(
  public.claim_referral((select code from public.referral_codes)), 'self', '自分のコードは self'
);
select is(public.claim_referral(lower(current_setting('test.w_code'))), 'claimed', 'F も W の招待を受ける（小文字でも使える）');
reset role;

-- -----------------------------------------------------------------------------
-- 成立と特典
-- -----------------------------------------------------------------------------
-- M（男性）の年齢確認が済むと成立する。M は1か月無料、W（女性）はAIの会話が増える
update public.profiles set age_verified_at = now(), status = 'active'
where user_id = 'c2000000-0000-0000-0000-000000000002';
select is(
  (select status || '/' || inviter_rewarded::text from public.referrals
   where invitee_id = 'c2000000-0000-0000-0000-000000000002'),
  'qualified/true',
  '招待された男性の年齢確認が済むと、紹介が成立する'
);
select is(
  (select kind || '/' || status from public.referral_rewards
   where user_id = 'c2000000-0000-0000-0000-000000000002'),
  'free_month/pending',
  '招待された男性には、1か月無料（Stripe への適用待ち）'
);
select is(
  (select kind || '/' || status from public.referral_rewards
   where user_id = 'c1000000-0000-0000-0000-000000000001'),
  'ai_bonus/applied',
  '紹介した女性には、AIの会話が増える特典'
);
select ok(
  (select ai_bonus_until between now() + interval '29 days' and now() + interval '31 days'
   from public.referral_rewards where user_id = 'c1000000-0000-0000-0000-000000000001'),
  'AIの会話が増えるのは30日間'
);

-- F（女性）は年齢確認だけでは成立しない。顔写真が承認されると成立し、W の特典の期間が延びる
update public.profiles set age_verified_at = now(), status = 'active'
where user_id = 'c3000000-0000-0000-0000-000000000003';
select is(
  (select status from public.referrals where invitee_id = 'c3000000-0000-0000-0000-000000000003'),
  'pending',
  '招待された女性は、顔写真が承認されるまで成立しない'
);
insert into public.photos (user_id, storage_path, review_status)
values ('c3000000-0000-0000-0000-000000000003', 'c3000000-0000-0000-0000-000000000003/a.jpg', 'pending');
update public.photos set review_status = 'approved'
where user_id = 'c3000000-0000-0000-0000-000000000003';
select is(
  (select status from public.referrals where invitee_id = 'c3000000-0000-0000-0000-000000000003'),
  'qualified',
  '顔写真が承認されると成立する'
);
select is(
  (select kind from public.referral_rewards where user_id = 'c3000000-0000-0000-0000-000000000003'),
  'ai_bonus',
  '招待された女性には、AIの会話が増える特典'
);
select ok(
  (select max(ai_bonus_until) > now() + interval '59 days'
   from public.referral_rewards where user_id = 'c1000000-0000-0000-0000-000000000001'),
  '特典の期間中にもう1人成立すると、AIの会話が増える期間が30日延びる'
);

-- -----------------------------------------------------------------------------
-- 月の上限：紹介した人の特典は1か月に5人分まで（招待された人の特典は出る）
-- -----------------------------------------------------------------------------
insert into public.referral_rewards (invitee_id, user_id, role, kind, status, ai_bonus_until, applied_at)
select gen_random_uuid(), 'c1000000-0000-0000-0000-000000000001', 'inviter', 'ai_bonus', 'applied',
       now() + interval '30 days', now()
from generate_series(1, 3);
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                        raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
values ('00000000-0000-0000-0000-000000000000', 'c5000000-0000-0000-0000-000000000005', 'authenticated',
        'authenticated', 'n@example.com', '', now(), '{"provider":"email","providers":["email"]}', '{}', now(), now());
update public.profiles set gender = 'male', prefecture = '13'
where user_id = 'c5000000-0000-0000-0000-000000000005';
insert into public.referrals (invitee_id, inviter_id)
values ('c5000000-0000-0000-0000-000000000005', 'c1000000-0000-0000-0000-000000000001');
update public.profiles set age_verified_at = now(), status = 'active'
where user_id = 'c5000000-0000-0000-0000-000000000005';
select is(
  (select status || '/' || inviter_rewarded::text from public.referrals
   where invitee_id = 'c5000000-0000-0000-0000-000000000005'),
  'qualified/false',
  '今月すでに5人分の特典を受け取っていれば、紹介した人には特典を出さない'
);
select is(
  (select kind from public.referral_rewards where user_id = 'c5000000-0000-0000-0000-000000000005'),
  'free_month',
  '上限のときも、招待された人には特典が出る'
);

-- -----------------------------------------------------------------------------
-- 読める範囲
-- -----------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims to '{"sub":"c1000000-0000-0000-0000-000000000001","role":"authenticated"}';
select is((select count(*) from public.referrals), 3::bigint, '紹介した人は、自分が紹介した分を読める');
select is(
  (select count(*) from public.referral_rewards
   where user_id <> 'c1000000-0000-0000-0000-000000000001'),
  0::bigint,
  'ほかの人の特典は読めない'
);
select is((select count(*) from public.referral_codes), 1::bigint, 'ほかの人の招待コードは読めない');
reset role;

set local role authenticated;
set local request.jwt.claims to '{"sub":"c4000000-0000-0000-0000-000000000004","role":"authenticated"}';
select is((select count(*) from public.referrals), 0::bigint, '関係のない人は紹介を読めない');
select is((select count(*) from public.referral_rewards), 0::bigint, '関係のない人は特典を読めない');
reset role;

-- -----------------------------------------------------------------------------
-- 退会：招待コードを消し、使っていない特典を取り消す。利用停止の人のコードは使えない
-- -----------------------------------------------------------------------------
update public.profiles set status = 'deleted', deleted_at = now()
where user_id = 'c2000000-0000-0000-0000-000000000002';
select is(
  (select status from public.referral_rewards where user_id = 'c2000000-0000-0000-0000-000000000002'),
  'canceled',
  '退会すると、使っていない特典は取り消す'
);
update public.profiles set status = 'banned' where user_id = 'c1000000-0000-0000-0000-000000000001';
select is(public.referral_code_is_valid(current_setting('test.w_code')), false, '利用停止の人の招待コードは使えない');
update public.profiles set status = 'deleted', deleted_at = now()
where user_id = 'c1000000-0000-0000-0000-000000000001';
select is(
  (select count(*) from public.referral_codes where user_id = 'c1000000-0000-0000-0000-000000000001'),
  0::bigint,
  '退会すると、招待コードは消える'
);

select * from finish();
rollback;
