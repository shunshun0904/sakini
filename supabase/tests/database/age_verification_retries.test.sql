-- 年齢確認の出し直しの上限（設計判断 80）：3回却下されたら申請できない。運営が認めると、それより前の却下は数えない
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                        raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
values ('00000000-0000-0000-0000-000000000000', 'a9e70000-0000-0000-0000-000000000001', 'authenticated',
        'authenticated', 'age-retry@example.com', '', now(),
        '{"provider":"email","providers":["email"]}', '{}', now(), now());
update public.profiles
set status = 'onboarding', consented_at = now(), terms_version = '2026-11-24', prefecture = '13'
where user_id = 'a9e70000-0000-0000-0000-000000000001';

-- 却下が2回（1時間前）
insert into public.age_verifications (user_id, document_type, storage_path, selfie_path, selfie_pose,
                                      status, reviewed_at, reject_reason)
select 'a9e70000-0000-0000-0000-000000000001', 'drivers_license',
       'a9e70000-0000-0000-0000-000000000001/doc' || n || '.jpg',
       'a9e70000-0000-0000-0000-000000000001/selfie' || n || '.jpg', 'peace',
       'rejected', now() - interval '1 hour', '読み取れません'
from generate_series(1, 2) as n;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"a9e70000-0000-0000-0000-000000000001","role":"authenticated"}', true);
select results_eq(
  $$select rejections, max_rejections, blocked from public.age_verification_retry()$$,
  $$values (2, 3, false)$$,
  '却下が2回なら、まだ出し直せる'
);
select throws_ok(
  $$update public.profiles set age_retry_reset_at = now() where user_id = 'a9e70000-0000-0000-0000-000000000001'$$,
  '42501', null, '本人は出し直しの回数を戻せない'
);
reset role;

-- 3回目の却下
insert into public.age_verifications (user_id, document_type, storage_path, selfie_path, selfie_pose,
                                      status, reviewed_at, reject_reason)
values ('a9e70000-0000-0000-0000-000000000001', 'drivers_license',
        'a9e70000-0000-0000-0000-000000000001/doc3.jpg', 'a9e70000-0000-0000-0000-000000000001/selfie3.jpg',
        'peace', 'rejected', now() - interval '1 hour', '読み取れません');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"a9e70000-0000-0000-0000-000000000001","role":"authenticated"}', true);
select results_eq(
  $$select rejections, max_rejections, blocked from public.age_verification_retry()$$,
  $$values (3, 3, true)$$,
  '3回却下されたら、上限に達する'
);
select isnt(public.issue_selfie_pose(), null, 'ポーズの指定は受けられる');
select throws_ok(
  $$select * from public.age_verification_retries(array['a9e70000-0000-0000-0000-000000000001'::uuid])$$,
  '42501', null, '利用者は、ほかの人の出し直しの状況を読めない（運営の画面と審査の API だけ）'
);
select throws_ok(
  $$insert into public.age_verifications (user_id, document_type, storage_path, selfie_path, family_name)
    values ('a9e70000-0000-0000-0000-000000000001', 'drivers_license',
            'a9e70000-0000-0000-0000-000000000001/doc4.jpg', 'a9e70000-0000-0000-0000-000000000001/selfie4.jpg', '山田')$$,
  '42501', null, '上限に達したら、申請できない（API を通さなくても）'
);
reset role;

-- 運営の審査の画面と審査の API（service role）は、利用者ごとに読める。申請のない人は0回
set local role service_role;
select results_eq(
  $$select user_id, rejections, max_rejections, blocked
    from public.age_verification_retries(array['a9e70000-0000-0000-0000-000000000001'::uuid,
                                                'a9e70000-0000-0000-0000-0000000000ff'::uuid])
    order by user_id$$,
  $$values ('a9e70000-0000-0000-0000-000000000001'::uuid, 3, 3, true),
           ('a9e70000-0000-0000-0000-0000000000ff'::uuid, 0, 3, false)$$,
  '運営は利用者ごとの却下の回数と上限を読める'
);
reset role;

-- 運営が出し直しを認める
update public.profiles set age_retry_reset_at = now() where user_id = 'a9e70000-0000-0000-0000-000000000001';

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"a9e70000-0000-0000-0000-000000000001","role":"authenticated"}', true);
select results_eq(
  $$select rejections, blocked from public.age_verification_retry()$$,
  $$values (0, false)$$,
  '運営が認めると、それより前の却下は数えない'
);
select lives_ok(
  $$insert into public.age_verifications (user_id, document_type, storage_path, selfie_path, family_name)
    values ('a9e70000-0000-0000-0000-000000000001', 'drivers_license',
            'a9e70000-0000-0000-0000-000000000001/doc4.jpg', 'a9e70000-0000-0000-0000-000000000001/selfie4.jpg', '山田')$$,
  '出し直しを認めたあとは、申請できる'
);
reset role;

select * from finish();
rollback;
