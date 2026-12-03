-- 年齢確認の機械の確認（設計判断 174）：確かめる申請の取り出し、結果の記録、審査の後の読み取った値の削除、突き合わせ
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

-- ローカルに残っているデータの影響を受けないよう、このトランザクションの中だけ消す
delete from public.age_verification_checks;
delete from public.age_verifications;

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                        raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000', id::uuid, 'authenticated', 'authenticated', email, '', now(),
       '{"provider":"email","providers":["email"]}', '{}', now(), now()
from (values
  ('0a9c0001-0000-0000-0000-000000000001', 'agecheck-1@example.com'),
  ('0a9c0002-0000-0000-0000-000000000002', 'agecheck-2@example.com'),
  ('0a9c0003-0000-0000-0000-000000000003', 'agecheck-3@example.com'),
  ('0a9c0004-0000-0000-0000-000000000004', 'agecheck-4@example.com')
) as u(id, email);

update public.profiles p
set birth_date = v.birth_date::date, prefecture = '13', status = 'onboarding'
from (values
  ('0a9c0001-0000-0000-0000-000000000001', '1995-04-01'),
  ('0a9c0002-0000-0000-0000-000000000002', '1990-12-24'),
  ('0a9c0003-0000-0000-0000-000000000003', '2000-01-15'),
  ('0a9c0004-0000-0000-0000-000000000004', '1988-07-07')
) as v(id, birth_date)
where p.user_id = v.id::uuid;

-- 1：審査待ち（古い）。2：審査待ち（新しい）。3：審査済み（承認）。4：審査待ちだが書類の画像がない
insert into public.age_verifications
  (id, user_id, document_type, storage_path, selfie_path, status, reviewed_at, created_at)
values
  ('0a9c1001-0000-0000-0000-000000000001', '0a9c0001-0000-0000-0000-000000000001', 'drivers_license',
   '0a9c0001-0000-0000-0000-000000000001/doc.jpg', '0a9c0001-0000-0000-0000-000000000001/selfie.jpg',
   'pending', null, now() - interval '3 hours'),
  ('0a9c1002-0000-0000-0000-000000000002', '0a9c0002-0000-0000-0000-000000000002', 'passport',
   '0a9c0002-0000-0000-0000-000000000002/doc.jpg', '0a9c0002-0000-0000-0000-000000000002/selfie.jpg',
   'pending', null, now() - interval '1 hour'),
  ('0a9c1003-0000-0000-0000-000000000003', '0a9c0003-0000-0000-0000-000000000003', 'drivers_license',
   '0a9c0003-0000-0000-0000-000000000003/doc.jpg', '0a9c0003-0000-0000-0000-000000000003/selfie.jpg',
   'approved', now(), now() - interval '5 hours'),
  ('0a9c1004-0000-0000-0000-000000000004', '0a9c0004-0000-0000-0000-000000000004', 'drivers_license',
   null, null, 'pending', null, now() - interval '4 hours');

-- 利用者からは読めず、関数も呼べない
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0a9c0001-0000-0000-0000-000000000001","role":"authenticated"}', true);
select throws_ok($$select * from public.age_verification_checks$$, '42501', null, '利用者は機械の確認の結果を読めない');
select throws_ok($$select * from public.age_checks_due()$$, '42501', null, '利用者は確かめる申請を取り出せない');
select throws_ok(
  $$select public.record_age_verification_check('0a9c1001-0000-0000-0000-000000000001', 'pass', '{}')$$,
  '42501', null, '利用者は確認の結果を書けない'
);
select throws_ok($$select * from public.admin_age_check_summary()$$, '42501', null, '利用者は突き合わせを読めない');
reset role;
set local role anon;
select throws_ok($$select * from public.age_checks_due()$$, '42501', null, 'ログインしていない人も取り出せない');
reset role;

-- 確かめる申請：審査待ちで書類の画像があるもの（古い順。申告の生年月日も返す）
select results_eq(
  $$select verification_id, declared_birth_date from public.age_checks_due()$$,
  $$values ('0a9c1001-0000-0000-0000-000000000001'::uuid, '1995-04-01'::date),
           ('0a9c1002-0000-0000-0000-000000000002'::uuid, '1990-12-24'::date)$$,
  '審査待ちで書類の画像がある申請を、古い順に返す（審査済みと、画像のない申請は返さない）'
);
select is((select count(*)::int from public.age_checks_due(1)), 1, '件数の上限を守る');

-- 結果を残す
select ok(
  public.record_age_verification_check(
    '0a9c1001-0000-0000-0000-000000000001', 'review', array['face_mismatch'], '1995-04-01',
    '運転免許証', '東京都公安委員会', 81.25, 95, 'peace', 'anthropic.claude-haiku-5-5'
  ),
  '審査待ちの申請には結果を残せる'
);
select results_eq(
  $$select outcome, reasons, document_birth_date, document_name, face_similarity, attempts
    from public.age_verification_checks where verification_id = '0a9c1001-0000-0000-0000-000000000001'$$,
  $$values ('review'::text, array['face_mismatch']::text[], '1995-04-01'::date, '運転免許証'::text, 81.25::numeric, 1)$$,
  '残した結果を読める'
);
select ok(
  not public.record_age_verification_check('0a9c1001-0000-0000-0000-000000000001', 'pass', '{}'),
  'pass・review の結果は書き換えない'
);
select is(
  (select outcome from public.age_verification_checks where verification_id = '0a9c1001-0000-0000-0000-000000000001'),
  'review',
  '書き換えようとしても、前の結果のまま'
);
select ok(
  not public.record_age_verification_check('0a9c1003-0000-0000-0000-000000000003', 'pass', '{}'),
  '審査済みの申請には結果を残さない'
);
select is(
  (select count(*)::int from public.age_verification_checks where verification_id = '0a9c1003-0000-0000-0000-000000000003'),
  0,
  '審査済みの申請の結果の行はできない'
);
select results_eq(
  $$select verification_id from public.age_checks_due()$$,
  $$values ('0a9c1002-0000-0000-0000-000000000002'::uuid)$$,
  '結果を残した申請は、もう返さない'
);

-- 確認そのものができなかった（error）ときは、間をおいて上限の回数までやり直す
select ok(
  public.record_age_verification_check('0a9c1002-0000-0000-0000-000000000002', 'error', array['service_error']),
  'error の結果を残せる'
);
select is((select count(*)::int from public.age_checks_due()), 0, 'error の直後はやり直さない');
select results_eq(
  $$select verification_id from public.age_checks_due(p_now => now() + interval '31 minutes')$$,
  $$values ('0a9c1002-0000-0000-0000-000000000002'::uuid)$$,
  '30分たったら、error の申請をやり直す'
);
select ok(
  public.record_age_verification_check(
    '0a9c1002-0000-0000-0000-000000000002', 'error', array['service_error'], p_now => now() + interval '31 minutes'
  ),
  'やり直しても error なら、結果を書き換える'
);
select ok(
  public.record_age_verification_check(
    '0a9c1002-0000-0000-0000-000000000002', 'error', array['service_error'], p_now => now() + interval '62 minutes'
  ),
  '3回目も error なら、結果を書き換える'
);
select is(
  (select attempts from public.age_verification_checks where verification_id = '0a9c1002-0000-0000-0000-000000000002'),
  3,
  'やり直した回数を数える'
);
select is(
  (select count(*)::int from public.age_checks_due(p_now => now() + interval '2 hours')),
  0,
  '上限の回数（3回）に達したら、もうやり直さない（運営の目視に任せる）'
);
update public.age_verification_checks set attempts = 2 where verification_id = '0a9c1002-0000-0000-0000-000000000002';
select ok(
  public.record_age_verification_check(
    '0a9c1002-0000-0000-0000-000000000002', 'pass', '{}', '1990-12-24', '旅券', '外務大臣', 99.1, 95, 'thumbs_up',
    'anthropic.claude-haiku-5-5', now() + interval '3 hours'
  ),
  'error のあとに確かめられたら、結果を書き換える'
);
select results_eq(
  $$select outcome, attempts from public.age_verification_checks
    where verification_id = '0a9c1002-0000-0000-0000-000000000002'$$,
  $$values ('pass'::text, 3)$$,
  'やり直して確かめられた結果になる'
);

-- 審査が済んだら、読み取った値を消す（結果・理由・似ている度合いは残す）
update public.age_verifications
set status = 'rejected', reviewed_at = now(), reject_reason = '自撮りの顔が書類と違う'
where id = '0a9c1001-0000-0000-0000-000000000001';
select results_eq(
  $$select outcome, reasons, document_birth_date, document_name, document_issuer, face_similarity
    from public.age_verification_checks where verification_id = '0a9c1001-0000-0000-0000-000000000001'$$,
  $$values ('review'::text, array['face_mismatch']::text[], null::date, null::text, null::text, 81.25::numeric)$$,
  '審査が済んだら、書類から読み取った値（生年月日・名称・発行者）を消す'
);
select is(
  (select document_name from public.age_verification_checks where verification_id = '0a9c1002-0000-0000-0000-000000000002'),
  '旅券',
  '審査待ちの申請の読み取った値は残る'
);

-- 機械の結果と運営の判断の突き合わせ
select results_eq(
  $$select outcome, decision, item_count from public.admin_age_check_summary()$$,
  $$values ('pass'::text, 'pending'::text, 1), ('review'::text, 'rejected'::text, 1)$$,
  '機械の結果ごとに、運営の判断（承認・却下・審査待ち）の件数を返す'
);
select is(
  (select count(*)::int from public.admin_age_check_summary(now() + interval '1 day')),
  0,
  '期間より前の確認は数えない'
);

-- 申請が消えたら、結果も消える
delete from public.age_verifications where id = '0a9c1002-0000-0000-0000-000000000002';
select is(
  (select count(*)::int from public.age_verification_checks where verification_id = '0a9c1002-0000-0000-0000-000000000002'),
  0,
  '申請が消えたら、機械の確認の結果も消える'
);

select * from finish();
rollback;
