-- 年齢確認の自撮りの顔の数値での二重登録の見つけ方（設計判断 189）
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

-- -----------------------------------------------------------------------------
-- 利用者：申請する人（A）、前からいる人（B）、利用停止になる人（C）、ふつうに退会する人（D）、
-- 審査用のアカウント（R）、運営者（O）、A のあとに申請する人（G）、自撮りのない申請（N）、
-- 照らし合わせの途中で却下される人（U）、照らし合わせをやり直す人（V）
-- -----------------------------------------------------------------------------
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                        raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000', id::uuid, 'authenticated', 'authenticated', email, '',
       now(), app::jsonb, '{}', now(), now()
from (values
  ('1fa00000-0000-0000-0000-000000000001', 'face-a@example.com', '{"provider":"email"}'),
  ('1fa00000-0000-0000-0000-000000000002', 'face-b@example.com', '{"provider":"email"}'),
  ('1fa00000-0000-0000-0000-000000000003', 'face-c@example.com', '{"provider":"email"}'),
  ('1fa00000-0000-0000-0000-000000000004', 'face-d@example.com', '{"provider":"email"}'),
  ('1fa00000-0000-0000-0000-000000000005', 'face-r@example.com', '{"provider":"email"}'),
  ('1fa00000-0000-0000-0000-000000000006', 'face-o@example.com', '{"provider":"email","role":"operator"}'),
  ('1fa00000-0000-0000-0000-000000000007', 'face-g@example.com', '{"provider":"email"}'),
  ('1fa00000-0000-0000-0000-000000000008', 'face-n@example.com', '{"provider":"email"}'),
  ('1fa00000-0000-0000-0000-000000000009', 'face-u@example.com', '{"provider":"email"}'),
  ('1fa00000-0000-0000-0000-000000000010', 'face-v@example.com', '{"provider":"email"}')
) as u(id, email, app);

update public.profiles
set status = 'onboarding', consented_at = now(), terms_version = '2026-12-04', prefecture = '13',
    birth_date = '1995-05-05'
where user_id::text like '1fa00000-%';
insert into public.review_accounts (user_id, role) values ('1fa00000-0000-0000-0000-000000000005', 'reviewer');

-- 先に B・C・D が申請し、あとから A・G・R・O・N が申請する（ほかのテストの申請より前に並べる）
insert into public.age_verifications (id, user_id, document_type, family_name, selfie_path, created_at)
values
  ('1fa0a000-0000-0000-0000-000000000002', '1fa00000-0000-0000-0000-000000000002', 'drivers_license', '山田', 'b/selfie.jpg', '2000-01-01 00:00:02+00'),
  ('1fa0a000-0000-0000-0000-000000000003', '1fa00000-0000-0000-0000-000000000003', 'drivers_license', '佐藤', 'c/selfie.jpg', '2000-01-01 00:00:03+00'),
  ('1fa0a000-0000-0000-0000-000000000004', '1fa00000-0000-0000-0000-000000000004', 'drivers_license', '鈴木', 'd/selfie.jpg', '2000-01-01 00:00:04+00');

-- -----------------------------------------------------------------------------
-- 取り出しと結果の記録
-- -----------------------------------------------------------------------------
select results_eq(
  $$select verification_id from public.claim_identity_faces(3)$$,
  $$values ('1fa0a000-0000-0000-0000-000000000002'::uuid), ('1fa0a000-0000-0000-0000-000000000003'::uuid),
           ('1fa0a000-0000-0000-0000-000000000004'::uuid)$$,
  '審査待ちで自撮りのある申請を、古い順に取り出す'
);
select is(
  (select selfie_path from public.claim_identity_faces(3, 3, interval '30 minutes', now() + interval '1 hour') limit 1),
  'b/selfie.jpg',
  '途中で止まった申請は、間をおいてやり直す（自撮りの場所も返す）'
);
select is(
  (select attempts from private.identity_faces where verification_id = '1fa0a000-0000-0000-0000-000000000002'),
  2,
  'やり直した回数を数える'
);

select ok(
  public.record_identity_face('1fa0a000-0000-0000-0000-000000000002', '0000000b-0000-4000-8000-000000000002'),
  '登録した顔を残す'
);
select ok(
  public.record_identity_face('1fa0a000-0000-0000-0000-000000000003', '0000000c-0000-4000-8000-000000000003')
  and public.record_identity_face('1fa0a000-0000-0000-0000-000000000004', '0000000d-0000-4000-8000-000000000004'),
  'C と D の顔も残す'
);
select ok(
  not public.record_identity_face('1fa0a000-0000-0000-0000-000000000002', '0000000b-0000-4000-8000-0000000000ff'),
  '照らし合わせの済んだ申請には、あとから別の顔を残さない（ワーカーが登録した顔を消す）'
);
select ok(
  not public.record_identity_face('1fa0a000-0000-0000-0000-000000000099', '0000000e-0000-4000-8000-000000000099'),
  '取り出していない申請の結果は残さない'
);

-- B・C・D を承認する
update public.age_verifications set status = 'approved', reviewed_at = now()
where id in ('1fa0a000-0000-0000-0000-000000000002', '1fa0a000-0000-0000-0000-000000000003',
             '1fa0a000-0000-0000-0000-000000000004');

insert into public.age_verifications (id, user_id, document_type, family_name, selfie_path, created_at)
values
  ('1fa0a000-0000-0000-0000-000000000001', '1fa00000-0000-0000-0000-000000000001', 'passport', 'A', 'a/selfie.jpg', '2000-01-01 00:01:01+00'),
  ('1fa0a000-0000-0000-0000-000000000005', '1fa00000-0000-0000-0000-000000000005', 'passport', 'R', 'r/selfie.jpg', '2000-01-01 00:01:05+00'),
  ('1fa0a000-0000-0000-0000-000000000006', '1fa00000-0000-0000-0000-000000000006', 'passport', 'O', 'o/selfie.jpg', '2000-01-01 00:01:06+00'),
  ('1fa0a000-0000-0000-0000-000000000007', '1fa00000-0000-0000-0000-000000000007', 'passport', 'G', 'g/selfie.jpg', '2000-01-01 00:01:07+00'),
  ('1fa0a000-0000-0000-0000-000000000008', '1fa00000-0000-0000-0000-000000000008', 'passport', 'N', null, '2000-01-01 00:01:08+00');

select results_eq(
  $$select verification_id from public.claim_identity_faces(2)$$,
  $$values ('1fa0a000-0000-0000-0000-000000000001'::uuid), ('1fa0a000-0000-0000-0000-000000000007'::uuid)$$,
  '承認済み・審査用・運営者・自撮りのない申請は取り出さない'
);
select is_empty(
  $$select * from public.claim_identity_faces(100) where verification_id::text like '1fa0a000-%'$$,
  '照らし合わせ中の申請は、すぐには取り出し直さない'
);

-- A は B（99.1）と C（91.5）に似ている。コレクションにだけある顔と、自分の顔は残さない
select ok(
  public.record_identity_face(
    '1fa0a000-0000-0000-0000-000000000001', '0000000a-0000-4000-8000-000000000001',
    '[{"face_id": "0000000b-0000-4000-8000-000000000002", "similarity": 99.1},
      {"face_id": "0000000c-0000-4000-8000-000000000003", "similarity": 91.5},
      {"face_id": "00000000-0000-4000-8000-0000000000aa", "similarity": 95},
      {"face_id": "0000000a-0000-4000-8000-000000000001", "similarity": 100}]'::jsonb),
  'A の照らし合わせの結果を残す'
);
select bag_eq(
  $$select matched_face_id, similarity from private.identity_face_matches
    where verification_id = '1fa0a000-0000-0000-0000-000000000001'$$,
  $$values ('0000000b-0000-4000-8000-000000000002', 99.10), ('0000000c-0000-4000-8000-000000000003', 91.50)$$,
  'DB にある別の申請の顔だけを、似ている顔として残す'
);
select results_eq(
  $$select matched_user_id, matched_status, similarity
    from public.age_verification_face_checks(array['1fa0a000-0000-0000-0000-000000000001'::uuid])$$,
  $$values ('1fa00000-0000-0000-0000-000000000002'::uuid, 'registered', 99.10),
           ('1fa00000-0000-0000-0000-000000000003'::uuid, 'registered', 91.50)$$,
  '審査の画面に、似ている顔の承認済みのアカウントを出す（似ている順）'
);

-- G は A に似ている（あとから申請した人の照らし合わせで見つかった顔は、A の側にも出す）
select ok(
  public.record_identity_face(
    '1fa0a000-0000-0000-0000-000000000007', '0000000f-0000-4000-8000-000000000007',
    '[{"face_id": "0000000a-0000-4000-8000-000000000001", "similarity": 96}]'::jsonb),
  'G の照らし合わせの結果を残す'
);
select results_eq(
  $$select matched_user_id, matched_status from public.age_verification_face_checks(
      array['1fa0a000-0000-0000-0000-000000000001'::uuid]) where matched_status = 'pending'$$,
  $$values ('1fa00000-0000-0000-0000-000000000007'::uuid, 'pending')$$,
  'あとから申請した人の照らし合わせで見つかった顔も、審査待ちの別の申請として出す'
);
select results_eq(
  $$select matched_user_id, matched_status, similarity from public.age_verification_face_checks(
      array['1fa0a000-0000-0000-0000-000000000007'::uuid])$$,
  $$values ('1fa00000-0000-0000-0000-000000000001'::uuid, 'pending', 96.00)$$,
  'G の側にも A を出す'
);

-- 審査用のアカウントの顔は、照らし合わせで見つかっても出さない
insert into private.identity_faces (verification_id, face_id, indexed_at)
values ('1fa0a000-0000-0000-0000-000000000005', '00000005-0000-4000-8000-000000000005', now());
insert into private.identity_face_matches (verification_id, matched_face_id, similarity)
values ('1fa0a000-0000-0000-0000-000000000001', '00000005-0000-4000-8000-000000000005', 99.9);
select is_empty(
  $$select * from public.age_verification_face_checks(array['1fa0a000-0000-0000-0000-000000000001'::uuid])
    where matched_user_id = '1fa00000-0000-0000-0000-000000000005'$$,
  '審査用・架空の利用者・オーナーのテスト用のアカウントは、似ていても出さない'
);

-- -----------------------------------------------------------------------------
-- 利用停止・退会・却下
-- -----------------------------------------------------------------------------
update public.profiles set status = 'banned' where user_id = '1fa00000-0000-0000-0000-000000000003';
select is(
  (select matched_status from public.age_verification_face_checks(array['1fa0a000-0000-0000-0000-000000000001'::uuid])
   where matched_user_id = '1fa00000-0000-0000-0000-000000000003'),
  'unavailable',
  '利用停止の人は「ご利用いただけない人」として出す'
);

select * from public.purge_user_data('1fa00000-0000-0000-0000-000000000003');
select * from public.purge_user_data('1fa00000-0000-0000-0000-000000000004');
select isnt(
  (select retained_at from private.identity_faces where verification_id = '1fa0a000-0000-0000-0000-000000000003'),
  null,
  '利用停止の人の顔は、退会のあとも残す（残した時刻を付ける）'
);
select is(
  (select matched_status from public.age_verification_face_checks(array['1fa0a000-0000-0000-0000-000000000001'::uuid])
   where matched_user_id = '1fa00000-0000-0000-0000-000000000003'),
  'unavailable',
  '退会した利用停止の人も、ご利用いただけない人として見つかる'
);
select is_empty(
  $$select 1 from private.identity_faces where verification_id = '1fa0a000-0000-0000-0000-000000000004'$$,
  'ふつうに退会した人の顔は消す'
);
select is_empty(
  $$select * from public.age_verification_face_checks(array['1fa0a000-0000-0000-0000-000000000001'::uuid])
    where matched_user_id = '1fa00000-0000-0000-0000-000000000004'$$,
  'ふつうに退会した人は見つからない'
);

update public.age_verifications set status = 'rejected', reviewed_at = now(), reject_reason = 'すでに登録されています'
where id = '1fa0a000-0000-0000-0000-000000000007';
select is_empty(
  $$select 1 from private.identity_faces where verification_id = '1fa0a000-0000-0000-0000-000000000007'$$,
  '却下した申請の顔は消す（同じ人として却下したときも）'
);
select is_empty(
  $$select * from public.age_verification_face_checks(array['1fa0a000-0000-0000-0000-000000000001'::uuid])
    where matched_user_id = '1fa00000-0000-0000-0000-000000000007'$$,
  '却下した申請の顔は、ほかの申請の照らし合わせにも出ない'
);

-- 照らし合わせの途中で却下されたら、顔の ID が分からないので、申請の ID で探して消す
insert into public.age_verifications (id, user_id, document_type, family_name, selfie_path, created_at)
values ('1fa0a000-0000-0000-0000-000000000009', '1fa00000-0000-0000-0000-000000000009', 'passport', 'U', 'u/selfie.jpg', '2000-01-01 00:02:09+00');
select results_eq(
  $$select verification_id from public.claim_identity_faces(1)$$,
  $$values ('1fa0a000-0000-0000-0000-000000000009'::uuid)$$,
  'U を取り出す'
);
update public.age_verifications set status = 'rejected', reviewed_at = now(), reject_reason = '画像が不鮮明で読み取れない'
where id = '1fa0a000-0000-0000-0000-000000000009';
select ok(
  not public.record_identity_face('1fa0a000-0000-0000-0000-000000000009', '00000009-0000-4000-8000-000000000009'),
  '途中で却下された申請の結果は残さない（ワーカーが登録した顔をすぐ消す）'
);

select results_eq(
  $$select verification_id, face_id from public.identity_face_deletions_due()
    where verification_id::text like '1fa0a000-%'$$,
  $$values ('1fa0a000-0000-0000-0000-000000000004'::uuid, '0000000d-0000-4000-8000-000000000004'),
           ('1fa0a000-0000-0000-0000-000000000007'::uuid, '0000000f-0000-4000-8000-000000000007'),
           ('1fa0a000-0000-0000-0000-000000000009'::uuid, null)$$,
  'Rekognition から消す顔を、消した順に並べる（途中で止まった分は顔の ID なし）'
);
select is(
  public.finish_identity_face_deletions(array(
    select id from public.identity_face_deletions_due() where verification_id::text like '1fa0a000-%')),
  3,
  '消し終えた顔を順番待ちから外す'
);
select is_empty(
  $$select * from public.identity_face_deletions_due() where verification_id::text like '1fa0a000-%'$$,
  '順番待ちが空になる'
);

-- -----------------------------------------------------------------------------
-- やり直しの上限と、顔の数値を作れなかったとき
-- -----------------------------------------------------------------------------
insert into public.age_verifications (id, user_id, document_type, family_name, selfie_path, created_at)
values ('1fa0a000-0000-0000-0000-000000000010', '1fa00000-0000-0000-0000-000000000010', 'passport', 'V', 'v/selfie.jpg', '2000-01-01 00:02:10+00');
select results_eq(
  $$select verification_id from public.claim_identity_faces(1, 2, interval '30 minutes', now() - interval '2 hours')$$,
  $$values ('1fa0a000-0000-0000-0000-000000000010'::uuid)$$,
  'V を取り出す（2時間前）'
);
select results_eq(
  $$select verification_id from public.claim_identity_faces(1, 2)$$,
  $$values ('1fa0a000-0000-0000-0000-000000000010'::uuid)$$,
  '途中で止まった V を取り出し直す'
);
select is_empty(
  $$select * from public.claim_identity_faces(1, 2, interval '30 minutes', now() + interval '2 hours')
    where verification_id::text like '1fa0a000-%'$$,
  'やり直しは上限の回数まで'
);
select ok(public.record_identity_face('1fa0a000-0000-0000-0000-000000000010', null), '顔の数値を作れなかったことも残す');
select results_eq(
  $$select face_found, matched_user_id from public.age_verification_face_checks(
      array['1fa0a000-0000-0000-0000-000000000010'::uuid])$$,
  $$values (false, null::uuid)$$,
  '審査の画面に、顔の数値を作れなかったことを出す'
);
select results_eq(
  $$select distinct verification_id, face_found from public.age_verification_face_checks(
      array['1fa0a000-0000-0000-0000-000000000001'::uuid, '1fa0a000-0000-0000-0000-000000000008'::uuid])$$,
  $$values ('1fa0a000-0000-0000-0000-000000000001'::uuid, true)$$,
  '照らし合わせていない申請（自撮りなし）は返さない'
);

-- -----------------------------------------------------------------------------
-- 権限：サーバー（service role）だけが使える
-- -----------------------------------------------------------------------------
select ok(
  not has_function_privilege('authenticated', 'public.claim_identity_faces(integer, integer, interval, timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'public.record_identity_face(uuid, text, jsonb, timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'public.identity_face_deletions_due(integer)', 'execute')
  and not has_function_privilege('authenticated', 'public.finish_identity_face_deletions(bigint[])', 'execute')
  and not has_function_privilege('authenticated', 'public.age_verification_face_checks(uuid[])', 'execute')
  and not has_function_privilege('anon', 'public.age_verification_face_checks(uuid[])', 'execute'),
  '利用者は顔の照らし合わせの関数を使えない'
);
select ok(
  has_function_privilege('service_role', 'public.claim_identity_faces(integer, integer, interval, timestamptz)', 'execute')
  and has_function_privilege('service_role', 'public.age_verification_face_checks(uuid[])', 'execute'),
  'サーバーは使える'
);
select ok(
  not has_table_privilege('authenticated', 'private.identity_faces', 'select')
  and not has_table_privilege('anon', 'private.identity_face_matches', 'select'),
  '利用者は顔の表を読めない'
);

select * from finish();
rollback;
