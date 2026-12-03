-- サービスの段階：事前登録・β版は全員がメッセージまで無料、正式公開は料金あり
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                        raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
values ('00000000-0000-0000-0000-000000000000', 'd1000000-0000-0000-0000-000000000001', 'authenticated',
        'authenticated', 'phase@example.com', '', now(), '{"provider":"email","providers":["email"]}', '{}', now(), now());
update public.profiles set display_name = 'とおる', gender = 'male', status = 'active', age_verified_at = now()
where user_id = 'd1000000-0000-0000-0000-000000000001';

-- 事前登録（マイグレーションの初期値。E2E の後でも流せるよう、ここで事前登録にそろえる）
update public.service_settings set value = '"prelaunch"' where key = 'service_phase';
set local role anon;
select is(public.service_phase(), 'prelaunch', '未ログインでも段階を読める（事前登録）');
reset role;

-- 事前登録・β版：有料会員でない男性も、メッセージの権利がある
set local role authenticated;
set local request.jwt.claims to '{"sub":"d1000000-0000-0000-0000-000000000001","role":"authenticated"}';
select is(public.can_message(), true, '事前登録の間は、有料会員でない男性もメッセージの権利がある');
select is((select reason from public.messaging_access()), 'beta', '理由は beta');
reset role;

update public.service_settings set value = '"beta"' where key = 'service_phase';
set local role authenticated;
set local request.jwt.claims to '{"sub":"d1000000-0000-0000-0000-000000000001","role":"authenticated"}';
select is(public.service_phase(), 'beta', 'β版に切り替えられる');
select is(public.can_message(), true, 'β版の間は、有料会員でない男性もメッセージの権利がある');
reset role;

-- 正式公開：料金のきまりに戻る
update public.service_settings set value = '"live"' where key = 'service_phase';
set local role authenticated;
set local request.jwt.claims to '{"sub":"d1000000-0000-0000-0000-000000000001","role":"authenticated"}';
select is(public.can_message(), false, '正式公開の後は、有料会員でない男性にメッセージの権利はない');
select is((select reason from public.messaging_access()), 'none', '理由は none');
reset role;

-- 知らない値は、料金ありとして扱う
update public.service_settings set value = '"unknown"' where key = 'service_phase';
select is(public.service_phase(), 'live', '知らない値のときは、料金ありとして扱う');

-- 利用者は段階を書き換えられない（service_settings を書く権限がない。設計判断 152）
update public.service_settings set value = '"live"' where key = 'service_phase';
set local role authenticated;
set local request.jwt.claims to '{"sub":"d1000000-0000-0000-0000-000000000001","role":"authenticated"}';
select throws_ok(
  $$ update public.service_settings set value = '"beta"' where key = 'service_phase' $$,
  '42501', null,
  '利用者は service_settings を書き換えられない'
);
reset role;
select is(public.service_phase(), 'live', '利用者はサービスの段階を変えられない');

-- 切り替えの関数は service role だけが使える
set local role authenticated;
set local request.jwt.claims to '{"sub":"d1000000-0000-0000-0000-000000000001","role":"authenticated"}';
select throws_ok(
  $$ select public.set_service_phase('beta', null) $$,
  '42501',
  null,
  '利用者は切り替えの関数を使えない'
);
reset role;

set local role service_role;
select throws_ok(
  $$ select public.set_service_phase('gamma', null) $$,
  '22023',
  null,
  '知らない段階には切り替えられない'
);
reset role;

-- 事前登録の間に受け取った「AIの会話が増える」特典は、事前登録が終わる日から数え直す
update public.service_settings set value = '"prelaunch"' where key = 'service_phase';
insert into public.referral_rewards (invitee_id, user_id, role, kind, status, ai_bonus_until, applied_at, created_at)
values
  (gen_random_uuid(), 'd1000000-0000-0000-0000-000000000001', 'inviter', 'ai_bonus', 'applied',
   now() - interval '10 days', now() - interval '40 days', now() - interval '40 days'),
  (gen_random_uuid(), 'd1000000-0000-0000-0000-000000000001', 'inviter', 'ai_bonus', 'applied',
   now() + interval '20 days', now() - interval '35 days', now() - interval '35 days');

set local role service_role;
select is(
  public.set_service_phase('beta', 'd1000000-0000-0000-0000-000000000001'),
  'prelaunch',
  '切り替えると、前の段階を返す'
);
reset role;
select is(public.service_phase(), 'beta', 'β版に切り替わる');
select is(
  (select updated_by from public.service_settings where key = 'service_phase'),
  'd1000000-0000-0000-0000-000000000001'::uuid,
  '切り替えた運営者を記録する'
);
select results_eq(
  $$ select ai_bonus_until from public.referral_rewards
     where user_id = 'd1000000-0000-0000-0000-000000000001' and kind = 'ai_bonus'
     order by created_at $$,
  $$ values (now() + interval '60 days'), (now() + interval '120 days') $$,
  '特典は事前登録が終わる日から、1つにつき60日を続けてつなぐ（設計判断 164）'
);

-- 事前登録からの切り替えでなければ、特典の期間は変えない
update public.referral_rewards set ai_bonus_until = now() + interval '5 days'
where user_id = 'd1000000-0000-0000-0000-000000000001' and kind = 'ai_bonus';
set local role service_role;
select is(public.set_service_phase('live', null), 'beta', 'β版から正式公開に切り替える');
reset role;
select is(
  (select max(ai_bonus_until) from public.referral_rewards
   where user_id = 'd1000000-0000-0000-0000-000000000001' and kind = 'ai_bonus'),
  now() + interval '5 days',
  'β版から正式公開への切り替えでは、特典の期間は変えない'
);

select * from finish();
rollback;
