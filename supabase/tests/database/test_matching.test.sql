-- 事前登録の間の挙動テスト（設計判断 141）：テスト用アカウント（tester）、挙動テストの入り切り、
-- 架空の利用者とテスト用アカウントだけの候補、架空の利用者に届いた返事待ち、メールアドレスから利用者を探すこと、
-- 後片付けで挙動テストがオフになること。本物の利用者はテストの対象と組まない
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

-- ローカルに E2E などのデータが残っていても結果が変わらないよう、このトランザクションの中だけ片付ける
update public.profiles set status = 'paused' where status = 'active';
delete from public.agent_sessions;
delete from public.blocks;
delete from public.reports;

-- 利用者：架空の女性（F1）と男性（F2。どちらも30日前に作ったきりで開かない）、テスト用アカウントの男性
-- （T1：最近開いた、T2：8日前に開いたきり）、本物の男性（R1）、審査用アカウントの女性（V1）
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                        raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000', id::uuid, 'authenticated', 'authenticated', email, '', now(),
       '{"provider":"email","providers":["email"]}', '{}', now(), now()
from (values
  ('7a000000-0000-0000-0000-000000000001', 'tm-fake-1@example.com'),
  ('7a000000-0000-0000-0000-000000000002', 'tm-fake-2@example.com'),
  ('7a000000-0000-0000-0000-000000000003', 'TM-Tester-1@Example.com'),
  ('7a000000-0000-0000-0000-000000000004', 'tm-tester-2@example.com'),
  ('7a000000-0000-0000-0000-000000000005', 'tm-real@example.com'),
  ('7a000000-0000-0000-0000-000000000006', 'tm-reviewer@example.com')
) as u(id, email);

update public.profiles p
set display_name = v.name, gender = v.gender::public.gender, seeking_gender = v.seeking::public.gender,
    birth_date = '1993-03-03', prefecture = '13', status = 'active', consented_at = now(),
    terms_version = '2026-11-24', questionnaire_completed_at = now(), age_verified_at = now(),
    last_active_at = now() - v.since::interval
from (values
  ('7a000000-0000-0000-0000-000000000001', 'かすみ', 'female', 'male', '30 days'),
  ('7a000000-0000-0000-0000-000000000002', 'そうた', 'male', 'female', '30 days'),
  ('7a000000-0000-0000-0000-000000000003', 'てすと', 'male', 'female', '1 hour'),
  ('7a000000-0000-0000-0000-000000000004', 'てすつー', 'male', 'female', '8 days'),
  ('7a000000-0000-0000-0000-000000000005', 'ほんもの', 'male', 'female', '1 hour'),
  ('7a000000-0000-0000-0000-000000000006', 'しんさ', 'female', 'male', '1 hour')
) as v(id, name, gender, seeking, since)
where p.user_id = v.id::uuid;

select public.create_persona_version(u.id::uuid, '人物像', '{}', '{}', 'template', '0.1.0')
from (values ('7a000000-0000-0000-0000-000000000001'), ('7a000000-0000-0000-0000-000000000002'),
             ('7a000000-0000-0000-0000-000000000003'), ('7a000000-0000-0000-0000-000000000004'),
             ('7a000000-0000-0000-0000-000000000005'), ('7a000000-0000-0000-0000-000000000006')) as u(id);

-- -----------------------------------------------------------------------------
-- テスト用アカウント（tester）と、挙動テストの入り切り
-- -----------------------------------------------------------------------------
select lives_ok(
  $$ insert into public.review_accounts (user_id, role) values
       ('7a000000-0000-0000-0000-000000000001', 'counterpart'),
       ('7a000000-0000-0000-0000-000000000002', 'counterpart'),
       ('7a000000-0000-0000-0000-000000000003', 'tester'),
       ('7a000000-0000-0000-0000-000000000004', 'tester'),
       ('7a000000-0000-0000-0000-000000000006', 'reviewer') $$,
  'テスト用アカウント（tester）の印を付けられる'
);
select throws_ok(
  $$ insert into public.review_accounts (user_id, role) values ('7a000000-0000-0000-0000-000000000005', 'member') $$,
  '23514', null,
  '決めた印（reviewer・counterpart・tester）のほかは付けられない'
);
select is(
  (select value from public.service_settings where key = 'test_matching'),
  'false'::jsonb,
  '挙動テストの既定はオフ'
);

-- -----------------------------------------------------------------------------
-- 毎晩の AIマッチングの候補：本物の利用者と、挙動テストの対象は混ざらない
-- -----------------------------------------------------------------------------
select set_eq(
  $$ select user_id from public.list_test_matching_candidates() $$,
  $$ values ('7a000000-0000-0000-0000-000000000001'::uuid), ('7a000000-0000-0000-0000-000000000002'::uuid),
            ('7a000000-0000-0000-0000-000000000003'::uuid) $$,
  '挙動テストの候補は、架空の利用者（開かなくても対象）と、最近開いたテスト用アカウントだけ'
);
select set_eq(
  $$ select user_id from public.list_matching_candidates() $$,
  $$ values ('7a000000-0000-0000-0000-000000000005'::uuid) $$,
  '本物の利用者の候補には、架空の利用者・テスト用アカウント・審査用アカウントが入らない'
);
select is(
  (select pending_proposals from public.list_test_matching_candidates()
   where user_id = '7a000000-0000-0000-0000-000000000001'),
  0,
  '候補の列は本物の利用者の候補と同じ（返事待ちの数も返す）'
);

-- -----------------------------------------------------------------------------
-- 架空の利用者に届いた、返事待ちの AIマッチング（期限内の pending だけ。本物・テスト用の人の分は出さない）
-- -----------------------------------------------------------------------------
insert into public.agent_sessions (id, user_a, user_b, engine_name, engine_version, status, run_date)
values
  ('7a500000-0000-0000-0000-000000000001', '7a000000-0000-0000-0000-000000000001',
   '7a000000-0000-0000-0000-000000000003', 'mock', '0.1.0', 'done', current_date),
  ('7a500000-0000-0000-0000-000000000002', '7a000000-0000-0000-0000-000000000002',
   '7a000000-0000-0000-0000-000000000001', 'mock', '0.1.0', 'done', current_date - 5);
insert into public.proposals (id, session_id, user_id, counterpart_id, status, expires_at)
values
  -- F1 とテスト用アカウント T1 の組：F1 の分は返事待ち、T1 の分も返事待ち
  ('7a600000-0000-0000-0000-000000000001', '7a500000-0000-0000-0000-000000000001',
   '7a000000-0000-0000-0000-000000000001', '7a000000-0000-0000-0000-000000000003', 'pending',
   now() + interval '2 days'),
  ('7a600000-0000-0000-0000-000000000002', '7a500000-0000-0000-0000-000000000001',
   '7a000000-0000-0000-0000-000000000003', '7a000000-0000-0000-0000-000000000001', 'pending',
   now() + interval '2 days'),
  -- F2 の分は期限切れ、F1 の分は返事済み
  ('7a600000-0000-0000-0000-000000000003', '7a500000-0000-0000-0000-000000000002',
   '7a000000-0000-0000-0000-000000000002', '7a000000-0000-0000-0000-000000000001', 'pending',
   now() - interval '1 hour'),
  ('7a600000-0000-0000-0000-000000000004', '7a500000-0000-0000-0000-000000000002',
   '7a000000-0000-0000-0000-000000000001', '7a000000-0000-0000-0000-000000000002', 'declined',
   now() + interval '1 day');

select results_eq(
  $$ select proposal_id, user_id from public.list_test_agent_pending_proposals() $$,
  $$ values ('7a600000-0000-0000-0000-000000000001'::uuid, '7a000000-0000-0000-0000-000000000001'::uuid) $$,
  '架空の利用者の、期限内の返事待ちだけを返す（テスト用アカウントの分・期限切れ・返事済みは出さない）'
);

-- 架空の利用者の返事は、利用者と同じ関数で記録する。テスト用アカウントが先に「いいね」していれば本マッチング
select public.respond_to_proposal('7a600000-0000-0000-0000-000000000002', '7a000000-0000-0000-0000-000000000003',
                                  true, 4::smallint);
select is(
  (select match_id is not null from public.respond_to_proposal(
     '7a600000-0000-0000-0000-000000000001', '7a000000-0000-0000-0000-000000000001', true, 5::smallint)),
  true,
  '架空の利用者の自動の「いいね」で、テスト用アカウントとの本マッチングができる'
);
select is_empty(
  $$ select 1 from public.list_test_agent_pending_proposals() $$,
  '返事をしたら、返事待ちから外れる'
);

-- -----------------------------------------------------------------------------
-- メールアドレスから利用者を探す
-- -----------------------------------------------------------------------------
select is(
  public.find_user_id_by_email('  tm-tester-1@example.COM '),
  '7a000000-0000-0000-0000-000000000003'::uuid,
  '大文字・小文字と前後の空白は区別しない'
);
select is(public.find_user_id_by_email('nobody@example.com'), null::uuid, '見つからなければ null');

-- -----------------------------------------------------------------------------
-- 権限：利用者からは呼べず、service role だけが呼べる
-- -----------------------------------------------------------------------------
select ok(
  not has_function_privilege('anon', 'public.list_test_matching_candidates()', 'execute')
  and not has_function_privilege('authenticated', 'public.list_test_matching_candidates()', 'execute')
  and has_function_privilege('service_role', 'public.list_test_matching_candidates()', 'execute'),
  'list_test_matching_candidates は service role だけが呼べる'
);
select ok(
  not has_function_privilege('anon', 'public.list_test_agent_pending_proposals()', 'execute')
  and not has_function_privilege('authenticated', 'public.list_test_agent_pending_proposals()', 'execute')
  and has_function_privilege('service_role', 'public.list_test_agent_pending_proposals()', 'execute'),
  'list_test_agent_pending_proposals は service role だけが呼べる'
);
select ok(
  not has_function_privilege('anon', 'public.find_user_id_by_email(text)', 'execute')
  and not has_function_privilege('authenticated', 'public.find_user_id_by_email(text)', 'execute')
  and has_function_privilege('service_role', 'public.find_user_id_by_email(text)', 'execute'),
  'find_user_id_by_email は service role だけが呼べる'
);
select ok(
  (select bool_and(prosecdef and proconfig @> array['search_path=""']) from pg_proc
   where oid in ('public.list_test_matching_candidates()'::regprocedure,
                 'public.list_test_agent_pending_proposals()'::regprocedure,
                 'public.find_user_id_by_email(text)'::regprocedure)),
  '3つとも security definer で search_path が空'
);

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"7a000000-0000-0000-0000-000000000005","role":"authenticated"}', true);
select throws_ok($$ select * from public.list_test_matching_candidates() $$, '42501', null,
                 '利用者は挙動テストの候補を読めない');
select throws_ok($$ select public.find_user_id_by_email('tm-real@example.com') $$, '42501', null,
                 '利用者はメールアドレスから人を探せない');
select throws_ok($$ select 1 from public.service_settings where key = 'test_matching' $$, '42501', null,
                 '利用者は挙動テストの設定を読めない');
reset role;

-- -----------------------------------------------------------------------------
-- 後片付けで、挙動テストもオフになる
-- -----------------------------------------------------------------------------
update public.service_settings set value = 'true'::jsonb where key = 'test_matching';
select public.cleanup_test_agents();
select is(
  (select value from public.service_settings where key = 'test_matching'),
  'false'::jsonb,
  '架空の利用者を消すと、挙動テストもオフになる'
);
select ok(
  not has_function_privilege('service_role', 'public.cleanup_test_agents()', 'execute'),
  '後片付けは、これまでどおり service role からも呼べない（オーナーが SQL エディタで呼ぶ）'
);

select * from finish();
rollback;
