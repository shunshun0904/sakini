-- 年齢確認の氏名と、氏名＋生年月日の符号での二重登録の見つけ方（設計判断 188）
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

-- -----------------------------------------------------------------------------
-- 利用者：申請する人（A）、前からいる人（B）、利用停止になる人（C）、ふつうに退会する人（D）、
-- 審査用のアカウント（R）、運営者（O。審査もする）、同じ人として却下される人（E）
-- -----------------------------------------------------------------------------
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                        raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000', id::uuid, 'authenticated', 'authenticated', email, '',
       now(), app::jsonb, '{}', now(), now()
from (values
  ('1dc00000-0000-0000-0000-000000000001', 'name-a@example.com', '{"provider":"email"}'),
  ('1dc00000-0000-0000-0000-000000000002', 'name-b@example.com', '{"provider":"email"}'),
  ('1dc00000-0000-0000-0000-000000000003', 'name-c@example.com', '{"provider":"email"}'),
  ('1dc00000-0000-0000-0000-000000000004', 'name-d@example.com', '{"provider":"email"}'),
  ('1dc00000-0000-0000-0000-000000000005', 'name-r@example.com', '{"provider":"email"}'),
  ('1dc00000-0000-0000-0000-000000000006', 'name-o@example.com', '{"provider":"email","role":"operator"}'),
  ('1dc00000-0000-0000-0000-000000000007', 'name-e@example.com', '{"provider":"email"}')
) as u(id, email, app);

update public.profiles
set status = 'onboarding', consented_at = now(), terms_version = '2026-12-04', prefecture = '13',
    birth_date = '1995-05-05'
where user_id::text like '1dc00000-%';
insert into public.review_accounts (user_id, role) values ('1dc00000-0000-0000-0000-000000000005', 'reviewer');

-- B・C・D・R・O の年齢確認（審査待ち）。氏名を入れて出している
insert into public.age_verifications (id, user_id, document_type, family_name, given_name)
values
  ('1dc0a000-0000-0000-0000-000000000002', '1dc00000-0000-0000-0000-000000000002', 'drivers_license', '山田', '太郎'),
  ('1dc0a000-0000-0000-0000-000000000003', '1dc00000-0000-0000-0000-000000000003', 'drivers_license', '佐藤', '花子'),
  ('1dc0a000-0000-0000-0000-000000000004', '1dc00000-0000-0000-0000-000000000004', 'drivers_license', '鈴木', '一郎'),
  ('1dc0a000-0000-0000-0000-000000000005', '1dc00000-0000-0000-0000-000000000005', 'passport', 'TANAKA', null),
  ('1dc0a000-0000-0000-0000-000000000006', '1dc00000-0000-0000-0000-000000000006', 'passport', 'ITO', 'JIRO'),
  ('1dc0a000-0000-0000-0000-000000000007', '1dc00000-0000-0000-0000-000000000007', 'drivers_license', '山田', '太郎');

-- -----------------------------------------------------------------------------
-- 審査の関数：承認したら符号を残し、氏名を消す
-- -----------------------------------------------------------------------------
select throws_ok(
  $$select * from public.review_age_verification('1dc0a000-0000-0000-0000-000000000002',
      '1dc00000-0000-0000-0000-000000000006', 'approved', null, false,
      array[repeat('a', 64)], '2000-01-01')$$,
  '22023', 'birth date changed', '符号は、承認する生年月日で作ったものだけを残す'
);
select throws_ok(
  $$select * from public.review_age_verification('1dc0a000-0000-0000-0000-000000000002',
      '1dc00000-0000-0000-0000-000000000006', 'rejected', '画像が不鮮明で読み取れない', false,
      array[repeat('a', 64)], '1995-05-05')$$,
  '22023', 'name keys are kept only on approval', '却下では符号を残さない'
);
select throws_ok(
  $$select * from public.review_age_verification('1dc0a000-0000-0000-0000-000000000002',
      '1dc00000-0000-0000-0000-000000000006', 'approved', null, true)$$,
  '22023', 'only a rejection blocks retries', '出し直せなくするのは却下のときだけ'
);
select throws_ok(
  $$select * from public.review_age_verification('1dc0a000-0000-0000-0000-000000000002',
      '1dc00000-0000-0000-0000-000000000006', 'approved', null, false,
      array['not-a-hash'], '1995-05-05')$$,
  '23514', null, '符号の形（16進の64文字）でなければ残さない'
);

select lives_ok(
  $$select r.* from (values
      ('1dc0a000-0000-0000-0000-000000000002'::uuid, repeat('a', 64), repeat('1', 64)),
      ('1dc0a000-0000-0000-0000-000000000003'::uuid, repeat('c', 64), repeat('3', 64)),
      ('1dc0a000-0000-0000-0000-000000000004'::uuid, repeat('d', 64), repeat('4', 64)),
      ('1dc0a000-0000-0000-0000-000000000005'::uuid, repeat('e', 64), repeat('5', 64)),
      ('1dc0a000-0000-0000-0000-000000000006'::uuid, repeat('f', 64), repeat('6', 64))
    ) as v(id, k1, k2)
    cross join lateral public.review_age_verification(v.id, '1dc00000-0000-0000-0000-000000000006',
      'approved', null, false, array[v.k1, v.k2], '1995-05-05') as r$$,
  '運営は、符号を付けて承認できる'
);
select is(
  (select count(*)::int from public.age_verifications
   where user_id::text like '1dc00000-%' and status = 'approved'
     and (family_name is not null or given_name is not null)),
  0,
  '審査が済んだら、氏名は消える'
);
select is(
  (select count(*)::int from private.identity_name_keys k
   join public.age_verifications av on av.id = k.verification_id
   where av.user_id::text like '1dc00000-%'),
  10,
  '承認した申請ごとに、符号を2つ残す'
);
select is(
  (select family_name || given_name from public.age_verifications
   where id = '1dc0a000-0000-0000-0000-000000000007'),
  '山田太郎',
  '審査待ちの間は、運営が書類と見比べるために氏名を残す'
);

-- C は利用停止になる
select public.suspend_user('1dc00000-0000-0000-0000-000000000003');

-- -----------------------------------------------------------------------------
-- 申請：書類のとおりの氏名がなければ作れない（API を通さなくても）
-- -----------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"1dc00000-0000-0000-0000-000000000001","role":"authenticated"}', true);
select isnt(public.issue_selfie_pose(), null, '自撮りのポーズの指定を受ける');
select throws_ok(
  $$insert into public.age_verifications (user_id, document_type, storage_path, selfie_path)
    values ('1dc00000-0000-0000-0000-000000000001', 'drivers_license',
            '1dc00000-0000-0000-0000-000000000001/doc.jpg', '1dc00000-0000-0000-0000-000000000001/selfie.jpg')$$,
  '42501', null, '氏名のない申請は作れない'
);
select throws_ok(
  $$insert into public.age_verifications (user_id, document_type, storage_path, selfie_path,
                                          family_name, given_name, blocks_retry)
    values ('1dc00000-0000-0000-0000-000000000001', 'drivers_license',
            '1dc00000-0000-0000-0000-000000000001/doc.jpg', '1dc00000-0000-0000-0000-000000000001/selfie.jpg',
            '山田', '太郎', true)$$,
  '42501', null, '本人は、出し直せなくする印を付けられない（その列は書けない）'
);
select lives_ok(
  $$insert into public.age_verifications (user_id, document_type, storage_path, selfie_path,
                                          family_name, given_name)
    values ('1dc00000-0000-0000-0000-000000000001', 'drivers_license',
            '1dc00000-0000-0000-0000-000000000001/doc.jpg', '1dc00000-0000-0000-0000-000000000001/selfie.jpg',
            '山田', '太郎')$$,
  '書類のとおりの氏名があれば申請できる'
);
select throws_ok(
  $$select * from public.age_verification_name_matches(array['1dc0a000-0000-0000-0000-000000000001'::uuid],
                                                       array[repeat('a', 64)])$$,
  '42501', null, '利用者は、照らし合わせの結果を読めない（運営の画面だけ）'
);
select throws_ok(
  $$select count(*) from private.identity_name_keys$$,
  '42501', null, '利用者は、符号を読めない'
);
select throws_ok(
  $$select * from public.review_age_verification('1dc0a000-0000-0000-0000-000000000001',
      '1dc00000-0000-0000-0000-000000000001', 'approved', null, false, array[repeat('9', 64)], '1995-05-05')$$,
  '42501', null, '利用者は、自分で承認して符号を書けない'
);
reset role;
-- 以下で指しやすいよう、A の申請の ID をそろえる
update public.age_verifications set id = '1dc0a000-0000-0000-0000-000000000001'
where user_id = '1dc00000-0000-0000-0000-000000000001';

-- -----------------------------------------------------------------------------
-- 照らし合わせ：同じ符号の別のアカウント（運営の画面。service role）
-- -----------------------------------------------------------------------------
set local role service_role;
select results_eq(
  $$select matched_user_id::text collate "default", matched_status::text collate "default"
    from public.age_verification_name_matches(
      array_fill('1dc0a000-0000-0000-0000-000000000001'::uuid, array[5]),
      array[repeat('a', 64), repeat('c', 64), repeat('d', 64), repeat('e', 64), repeat('f', 64)])
    order by 1$$,
  $$values ('1dc00000-0000-0000-0000-000000000002', 'registered'),
           ('1dc00000-0000-0000-0000-000000000003', 'unavailable'),
           ('1dc00000-0000-0000-0000-000000000004', 'registered')$$,
  '同じ符号の別のアカウントを返す（利用停止なら unavailable。審査用のアカウントと運営者は外す）'
);
select is_empty(
  $$select * from public.age_verification_name_matches(array['1dc0a000-0000-0000-0000-000000000002'::uuid],
                                                       array[repeat('a', 64)])$$,
  '本人の前の申請（本人確認のやり直しなど）とは照らし合わせない'
);
select is_empty(
  $$select * from public.age_verification_name_matches(array['1dc0a000-0000-0000-0000-000000000006'::uuid],
                                                       array[repeat('a', 64)])$$,
  '申請した人が運営者なら照らし合わせない'
);
reset role;

-- -----------------------------------------------------------------------------
-- 退会：ふつうの退会では符号を消す。利用停止の人は、登録し直しを止めるため残す
-- -----------------------------------------------------------------------------
select * from public.purge_user_data('1dc00000-0000-0000-0000-000000000004');
select * from public.purge_user_data('1dc00000-0000-0000-0000-000000000003');
select is(
  (select count(*)::int from private.identity_name_keys k
   join public.age_verifications av on av.id = k.verification_id
   where av.user_id = '1dc00000-0000-0000-0000-000000000004'),
  0,
  'ふつうに退会した人の符号は消える'
);
select is(
  (select count(*)::int from private.identity_name_keys k
   join public.age_verifications av on av.id = k.verification_id
   where av.user_id = '1dc00000-0000-0000-0000-000000000003' and k.retained_at is not null),
  2,
  '利用停止の人の符号は、退会のあとも残す（残した時刻を付ける）'
);
set local role service_role;
select results_eq(
  $$select matched_user_id::text collate "default", matched_status::text collate "default"
    from public.age_verification_name_matches(
      array_fill('1dc0a000-0000-0000-0000-000000000001'::uuid, array[3]),
      array[repeat('a', 64), repeat('c', 64), repeat('d', 64)])
    order by 1$$,
  $$values ('1dc00000-0000-0000-0000-000000000002', 'registered'),
           ('1dc00000-0000-0000-0000-000000000003', 'unavailable')$$,
  '退会した利用停止の人は、ご利用いただけない人として見つかる。ふつうに退会した人は見つからない'
);
reset role;

-- -----------------------------------------------------------------------------
-- 同じ人の登録として却下すると、回数を待たずに出し直せない。運営が戻すと出し直せる
-- -----------------------------------------------------------------------------
select lives_ok(
  $$select * from public.review_age_verification('1dc0a000-0000-0000-0000-000000000007',
      '1dc00000-0000-0000-0000-000000000006', 'rejected', 'すでに登録されています', true)$$,
  '同じ人の登録として却下できる'
);
select results_eq(
  $$select blocks_retry, family_name is null and given_name is null from public.age_verifications
    where id = '1dc0a000-0000-0000-0000-000000000007'$$,
  $$values (true, true)$$,
  '出し直せなくする印が付き、氏名は消える'
);
select is(
  (select count(*)::int from private.identity_name_keys
   where verification_id = '1dc0a000-0000-0000-0000-000000000007'),
  0,
  '却下した申請の符号は残さない'
);
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"1dc00000-0000-0000-0000-000000000007","role":"authenticated"}', true);
select results_eq(
  $$select rejections, max_rejections, blocked from public.age_verification_retry()$$,
  $$values (1, 3, true)$$,
  '1回目の却下でも、出し直せない'
);
select isnt(public.issue_selfie_pose(), null, 'ポーズの指定は受けられる');
select throws_ok(
  $$insert into public.age_verifications (user_id, document_type, storage_path, selfie_path, family_name)
    values ('1dc00000-0000-0000-0000-000000000007', 'drivers_license',
            '1dc00000-0000-0000-0000-000000000007/doc.jpg', '1dc00000-0000-0000-0000-000000000007/selfie.jpg', '山田')$$,
  '42501', null, '出し直せない間は、申請できない'
);
reset role;

update public.profiles set age_retry_reset_at = now() where user_id = '1dc00000-0000-0000-0000-000000000007';
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"1dc00000-0000-0000-0000-000000000007","role":"authenticated"}', true);
select results_eq(
  $$select rejections, blocked from public.age_verification_retry()$$,
  $$values (0, false)$$,
  '運営が「出し直せるように戻す」と、出し直せる'
);
select lives_ok(
  $$insert into public.age_verifications (user_id, document_type, storage_path, selfie_path, family_name)
    values ('1dc00000-0000-0000-0000-000000000007', 'drivers_license',
            '1dc00000-0000-0000-0000-000000000007/doc.jpg', '1dc00000-0000-0000-0000-000000000007/selfie.jpg', '山田')$$,
  '戻したあとは申請できる（書類に名がない方は、名なしで出せる）'
);
reset role;

-- 退会による取り下げでも、氏名は消える
select * from public.purge_user_data('1dc00000-0000-0000-0000-000000000001');
select results_eq(
  $$select status::text collate "default", family_name, given_name from public.age_verifications
    where id = '1dc0a000-0000-0000-0000-000000000001'$$,
  $$values ('rejected', null::text, null::text)$$,
  '審査の前に退会したら、取り下げにして氏名を消す'
);

select * from finish();
rollback;
