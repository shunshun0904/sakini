-- サーバー用の関数（年齢確認の審査、ペルソナのバージョン、退会、回数制限）の動きを確かめる。
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                        raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
values
  ('00000000-0000-0000-0000-000000000000', '11111111-1111-1111-1111-111111111111', 'authenticated', 'authenticated',
   'adult@example.com', '', now(), '{"provider":"email","providers":["email"]}', '{}', now(), now()),
  ('00000000-0000-0000-0000-000000000000', '44444444-4444-4444-4444-444444444444', 'authenticated', 'authenticated',
   'minor@example.com', '', now(), '{"provider":"email","providers":["email"]}', '{}', now(), now()),
  ('00000000-0000-0000-0000-000000000000', '99999999-9999-9999-9999-999999999999', 'authenticated', 'authenticated',
   'op@example.com', '', now(), '{"provider":"email","providers":["email"],"role":"operator"}', '{}', now(), now());

update public.profiles
set consented_at = now(), terms_version = '2026-11-23', prefecture = '13', birth_date = '1995-04-01'
where user_id = '11111111-1111-1111-1111-111111111111';
-- 17歳（今日から数えて18年に1日足りない）
update public.profiles
set consented_at = now(), terms_version = '2026-11-23', prefecture = '13',
    birth_date = ((now() at time zone 'Asia/Tokyo')::date - interval '18 years' + interval '1 day')::date
where user_id = '44444444-4444-4444-4444-444444444444';

insert into public.age_verifications (id, user_id, document_type, storage_path, selfie_path) values
  ('dddddddd-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', 'drivers_license',
   '11111111-1111-1111-1111-111111111111/doc.jpg', '11111111-1111-1111-1111-111111111111/selfie.jpg'),
  ('dddddddd-0000-0000-0000-000000000002', '44444444-4444-4444-4444-444444444444', 'passport',
   '44444444-4444-4444-4444-444444444444/doc.jpg', '44444444-4444-4444-4444-444444444444/selfie.jpg');

-- -----------------------------------------------------------------------------
-- 年齢確認の審査
-- -----------------------------------------------------------------------------
select throws_ok(
  $$ select * from public.review_age_verification('dddddddd-0000-0000-0000-000000000002',
       '99999999-9999-9999-9999-999999999999', 'approved') $$,
  '22023', 'user is under 18',
  '18歳未満は承認できない'
);

select throws_ok(
  $$ select * from public.review_age_verification('dddddddd-0000-0000-0000-000000000002',
       '99999999-9999-9999-9999-999999999999', 'rejected', '  ') $$,
  '22023', 'reject reason is required',
  '却下には理由が必要'
);

select is(
  (select storage_path from public.review_age_verification('dddddddd-0000-0000-0000-000000000002',
     '99999999-9999-9999-9999-999999999999', 'rejected', '18歳未満のため')),
  '44444444-4444-4444-4444-444444444444/doc.jpg',
  '却下すると、削除すべき画像のパスが返る'
);

select is(
  (select storage_path from public.review_age_verification('dddddddd-0000-0000-0000-000000000001',
     '99999999-9999-9999-9999-999999999999', 'approved')),
  '11111111-1111-1111-1111-111111111111/doc.jpg',
  '承認すると、削除すべき画像のパスが返る'
);

select isnt(
  (select age_verified_at from public.profiles where user_id = '11111111-1111-1111-1111-111111111111'),
  null,
  '承認で profiles.age_verified_at が入る'
);

select is(
  (select status::text || '/' || reviewed_by::text from public.age_verifications
   where id = 'dddddddd-0000-0000-0000-000000000001'),
  'approved/99999999-9999-9999-9999-999999999999',
  '審査記録に状態と審査者が残る'
);

select throws_ok(
  $$ select * from public.review_age_verification('dddddddd-0000-0000-0000-000000000001',
       '99999999-9999-9999-9999-999999999999', 'rejected', '二重審査') $$,
  '55000', 'already reviewed',
  '審査済みの申請は再審査できない'
);

-- -----------------------------------------------------------------------------
-- ペルソナのバージョン
-- -----------------------------------------------------------------------------
select is(
  (public.create_persona_version('11111111-1111-1111-1111-111111111111', '最初のペルソナ',
     '{"smoking":"never"}', '{"tone":"polite"}', 'template', '0.1.0')).version,
  1,
  '最初のペルソナはバージョン1'
);
select is(
  (public.create_persona_version('11111111-1111-1111-1111-111111111111', '作り直したペルソナ',
     '{}', '{}', 'template', '0.1.0')).version,
  2,
  '作り直すとバージョン2'
);
select is(
  (select array_agg(version order by version) from public.agent_personas
   where user_id = '11111111-1111-1111-1111-111111111111' and is_active),
  array[2],
  '有効なペルソナは最新の1つだけ'
);

-- -----------------------------------------------------------------------------
-- 回数制限
-- -----------------------------------------------------------------------------
select ok(public.consume_rate_limit('test:key', 2, 60), '1回目は通る');
select ok(public.consume_rate_limit('test:key', 2, 60), '2回目は通る');
select ok(not public.consume_rate_limit('test:key', 2, 60), '3回目は上限で止まる');
select ok(public.consume_rate_limit('test:other', 2, 60), '別のキーは影響を受けない');

-- -----------------------------------------------------------------------------
-- 退会
-- -----------------------------------------------------------------------------
insert into public.questionnaire_answers (user_id, question_id, answer)
values ('11111111-1111-1111-1111-111111111111', 'smoking', '"never"');
insert into public.photos (user_id, storage_path)
values ('11111111-1111-1111-1111-111111111111', '11111111-1111-1111-1111-111111111111/p1.jpg');

select is(
  (select array_agg(bucket || ':' || path order by bucket, path)
   from public.purge_user_data('11111111-1111-1111-1111-111111111111')),
  array['id-documents:11111111-1111-1111-1111-111111111111/doc.jpg',
        'id-documents:11111111-1111-1111-1111-111111111111/selfie.jpg',
        'photos:11111111-1111-1111-1111-111111111111/p1.jpg'],
  '退会で削除すべき Storage のオブジェクト（書類・顔認証の自撮り・写真）が返る'
);
select is(
  (select count(*) from public.questionnaire_answers where user_id = '11111111-1111-1111-1111-111111111111'),
  0::bigint,
  '退会で質問票が消える'
);
select is(
  (select count(*) from public.agent_personas where user_id = '11111111-1111-1111-1111-111111111111'),
  0::bigint,
  '退会でペルソナが消える'
);
select is(
  (select count(*) from public.photos where user_id = '11111111-1111-1111-1111-111111111111'),
  0::bigint,
  '退会で写真が消える'
);
select is(
  (select status::text from public.profiles where user_id = '11111111-1111-1111-1111-111111111111'),
  'deleted',
  '退会で status が deleted になる'
);
select is(
  (select birth_date from public.profiles where user_id = '11111111-1111-1111-1111-111111111111'),
  null,
  '退会で生年月日が消える'
);
select is(
  (select count(*) from public.age_verifications
   where user_id = '11111111-1111-1111-1111-111111111111' and storage_path is null and selfie_path is null
     and reviewed_by is not null),
  1::bigint,
  '退会後も審査記録（審査者・日時）は残り、書類と自撮りの画像のパスは消える'
);

select * from finish();
rollback;
