-- 審査用アカウント：利用者からは読めず書けない。日次バッチの対象と、公開後に追う指標から外れる
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

-- ローカルに E2E などのデータが残っていても結果が変わらないよう、このトランザクションの中だけ
-- 既存の利用者を対象から外す（最後に rollback する）
update public.profiles set status = 'paused' where status = 'active';

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                        raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000', id::uuid, 'authenticated', 'authenticated', email, '', now(),
       '{"provider":"email","providers":["email"]}', '{}', now(), now()
from (values
  ('7e7e0000-0000-0000-0000-000000000001', 'review-reviewer@example.com'),
  ('7e7e0000-0000-0000-0000-000000000002', 'review-counterpart@example.com'),
  ('7e7e0000-0000-0000-0000-000000000003', 'review-member@example.com')
) as u(id, email);

update public.profiles p
set display_name = v.name, gender = v.gender::public.gender, seeking_gender = v.seeking::public.gender,
    birth_date = '1994-04-04', prefecture = '13', status = 'active', consented_at = now(),
    terms_version = '2026-11-23', questionnaire_completed_at = now(), age_verified_at = now()
from (values
  ('7e7e0000-0000-0000-0000-000000000001', 'かえで', 'female', 'male'),
  ('7e7e0000-0000-0000-0000-000000000002', 'はると', 'male', 'female'),
  ('7e7e0000-0000-0000-0000-000000000003', 'りく', 'male', 'female')
) as v(id, name, gender, seeking)
where p.user_id = v.id::uuid;

select public.create_persona_version(id::uuid, '人物像', '{}', '{}', 'template', '0.1.0')
from (values ('7e7e0000-0000-0000-0000-000000000001'), ('7e7e0000-0000-0000-0000-000000000002'),
             ('7e7e0000-0000-0000-0000-000000000003')) as u(id);

select is(
  (select array_agg(display_name order by display_name) from public.list_matching_candidates()),
  array['かえで', 'はると', 'りく'],
  '審査用の印を付ける前は、3人とも日次バッチの対象'
);
create temporary table metrics_before as select * from public.admin_metrics();

insert into public.review_accounts (user_id, role)
values ('7e7e0000-0000-0000-0000-000000000001', 'reviewer'),
       ('7e7e0000-0000-0000-0000-000000000002', 'counterpart');

select is(
  (select array_agg(display_name order by display_name) from public.list_matching_candidates()),
  array['りく'],
  '審査用アカウントと架空のお相手は、日次バッチの対象から外れる（実在の利用者とは組まない）'
);
select is(
  (select verified_users from public.admin_metrics()),
  (select verified_users - 2 from metrics_before),
  '公開後に追う指標にも数えない'
);

-- 利用者は審査用の印を読めず、自分に付けることもできない
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"7e7e0000-0000-0000-0000-000000000003","role":"authenticated"}', true);
select throws_ok(
  $$select user_id from public.review_accounts$$,
  '42501', null, '利用者は審査用アカウントの一覧を読めない'
);
select throws_ok(
  $$insert into public.review_accounts (user_id, role) values ('7e7e0000-0000-0000-0000-000000000003', 'reviewer')$$,
  '42501', null, '利用者は自分を審査用アカウントにできない（日次バッチから外れる抜け道にしない）'
);
reset role;

select throws_ok(
  $$insert into public.review_accounts (user_id, role) values ('7e7e0000-0000-0000-0000-000000000003', 'admin')$$,
  '23514', null, '役割は reviewer か counterpart だけ'
);

select * from finish();
rollback;
