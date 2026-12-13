-- 挙動テスト用の架空の利用者の入れ替え（設計判断 227）：作ってから14日たった人を古い順に上限まで消し、
-- 会話中の人と、架空の利用者でない人（テスト用アカウントなど）と会話・ブロック・通報がある人は消さない。
-- 挙動テストがオフなら何もしない。利用者からは呼べず、後片付けで定期実行も外れる
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

-- ---------------------------------------------------------------------------
-- 権限と定期実行
-- ---------------------------------------------------------------------------
select ok(
  not has_function_privilege('anon', 'public.retire_test_agents(integer, integer)', 'execute')
  and not has_function_privilege('authenticated', 'public.retire_test_agents(integer, integer)', 'execute')
  and not has_function_privilege('service_role', 'public.retire_test_agents(integer, integer)', 'execute'),
  'retire_test_agents は anon・authenticated・service_role から実行できない'
);
select ok(
  (select prosecdef and proconfig @> array['search_path=""'] from pg_proc
   where oid = 'public.retire_test_agents(integer, integer)'::regprocedure),
  'retire_test_agents は security definer で search_path が空'
);
select is(
  pg_get_function_arguments('public.retire_test_agents(integer, integer)'::regprocedure),
  'p_min_age_days integer DEFAULT 14, p_limit integer DEFAULT 2',
  '既定は、作ってから14日たった人を1回に2人まで'
);

set local role authenticated;
select throws_ok($$ select public.retire_test_agents() $$, '42501', null,
                 'authenticated は架空の利用者を消せない');
reset role;

select results_eq(
  $$ select schedule, command from cron.job where jobname = 'sakini-test-agents-retire' $$,
  $$ values ('35 2 * * *'::text, 'select public.retire_test_agents()'::text) $$,
  '日本時間の11:35（UTC 2:35）に1日1回、入れ替えの定期実行がある'
);

select throws_ok($$ select public.retire_test_agents(0, 2) $$, '22023', null, '日数が0以下ならエラー');
select throws_ok($$ select public.retire_test_agents(14, null) $$, '22023', null, '人数が空ならエラー');

-- ---------------------------------------------------------------------------
-- 用意：架空の利用者9人（A1〜A7 は古い。N1 は今日、N2 は13日前に作った）と、ほかの利用者
-- ---------------------------------------------------------------------------
-- ローカルに残っている架空の利用者があっても結果が変わらないよう消す（最後に rollback する）
delete from auth.users where email like 'success+sakini-test-agent-%@simulator.amazonses.com';

select count(public.create_test_agent()) from generate_series(1, 9);
create temporary table ag as
select row_number() over (order by u.email)::integer as n, u.id
from auth.users u
where u.email like 'success+sakini-test-agent-%@simulator.amazonses.com';
create function pg_temp.ag(integer) returns uuid language sql stable as $$ select id from ag where n = $1 $$;

-- 作った日を古くする（A1 がいちばん古い）
update auth.users u set created_at = now() - make_interval(days => v.days)
from (values (1, 30), (2, 29), (3, 28), (4, 27), (5, 26), (6, 25), (7, 24), (9, 13)) as v(n, days)
join ag on ag.n = v.n
where u.id = ag.id;

-- 本物の利用者（R）、テスト用アカウント（T）、架空の宛先だが審査用の印のない人（X1）、
-- 審査用の印（counterpart）だけで架空の宛先でない人（X2）。架空の利用者の通し番号に響かないよう、作った後に足す
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                        raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000', id::uuid, 'authenticated', 'authenticated', email, '', now(),
       '{"provider":"email","providers":["email"]}', '{}', now() - interval '40 days', now()
from (values
  ('7a7b0000-0000-0000-0000-000000000001', 'retire-real@example.com'),
  ('7a7b0000-0000-0000-0000-000000000002', 'retire-tester@example.com'),
  ('7a7b0000-0000-0000-0000-000000000003', 'success+sakini-test-agent-990@simulator.amazonses.com'),
  ('7a7b0000-0000-0000-0000-000000000004', 'retire-staff@example.com')
) as u(id, email);
insert into public.review_accounts (user_id, role) values
  ('7a7b0000-0000-0000-0000-000000000002', 'tester'),
  ('7a7b0000-0000-0000-0000-000000000004', 'counterpart');

-- A1 は N1 と会話中、A2 はテスト用アカウントと話し終えた、A3 と A4 は架空どうしで話し終えて提案と本マッチングまで
-- 進んだ、A5 は N2 と話し終えた、A6 はテスト用アカウントにブロックされ、A7 はテスト用アカウントに通報された
insert into public.agent_sessions (id, user_a, user_b, engine_name, engine_version, status) values
  ('7b7b0000-0000-0000-0000-000000000001', pg_temp.ag(1), pg_temp.ag(8), 'mock', '0', 'talking'),
  ('7b7b0000-0000-0000-0000-000000000002', pg_temp.ag(2), '7a7b0000-0000-0000-0000-000000000002', 'mock', '0', 'done'),
  ('7b7b0000-0000-0000-0000-000000000003', pg_temp.ag(3), pg_temp.ag(4), 'mock', '0', 'done'),
  ('7b7b0000-0000-0000-0000-000000000005', pg_temp.ag(5), pg_temp.ag(9), 'mock', '0', 'done');
insert into public.proposals (session_id, user_id, counterpart_id, expires_at) values
  ('7b7b0000-0000-0000-0000-000000000003', pg_temp.ag(3), pg_temp.ag(4), now() + interval '1 day'),
  ('7b7b0000-0000-0000-0000-000000000003', pg_temp.ag(4), pg_temp.ag(3), now() + interval '1 day');
insert into public.matches (user_a, user_b, session_id)
values (pg_temp.ag(3), pg_temp.ag(4), '7b7b0000-0000-0000-0000-000000000003');
insert into public.blocks (blocker_id, blocked_id) values ('7a7b0000-0000-0000-0000-000000000002', pg_temp.ag(6));
insert into public.reports (reporter_id, reported_id, reason)
values ('7a7b0000-0000-0000-0000-000000000002', pg_temp.ag(7), 'テスト');

-- ---------------------------------------------------------------------------
-- 挙動テストがオフなら何もしない
-- ---------------------------------------------------------------------------
update public.service_settings set value = 'false'::jsonb where key = 'test_matching';
select is(public.retire_test_agents(), 0, '挙動テストがオフなら消さない');
select is((select count(*)::integer from auth.users where id in (select id from ag)), 9, '9人とも残る');

-- ---------------------------------------------------------------------------
-- 古い順に上限まで消し、消さない人は飛ばす
-- ---------------------------------------------------------------------------
update public.service_settings set value = 'true'::jsonb where key = 'test_matching';

select is(public.retire_test_agents(), 2, '既定（14日・2人）で、上限の2人を消す');
select is(
  (select array_agg(n order by n) from ag where not exists (select 1 from auth.users u where u.id = ag.id)),
  array[3, 4],
  '会話中の A1 とテスト用アカウントと話した A2 を飛ばし、次に古い A3 と A4 を消す（A5 は残る）'
);
select is(
  (select count(*)::integer from public.agent_sessions where id = '7b7b0000-0000-0000-0000-000000000003')
  + (select count(*)::integer from public.proposals where session_id = '7b7b0000-0000-0000-0000-000000000003')
  + (select count(*)::integer from public.matches where session_id = '7b7b0000-0000-0000-0000-000000000003')
  + (select count(*)::integer from public.profiles where user_id in (pg_temp.ag(3), pg_temp.ag(4)))
  + (select count(*)::integer from public.review_accounts where user_id in (pg_temp.ag(3), pg_temp.ag(4))),
  0,
  '消した人の会話・提案・本マッチング・profiles・審査用の印も残らない'
);

select is(public.retire_test_agents(14, 4), 1, '上限を4人にしても、残りから消せるのは1人');
select is(
  (select array_agg(n order by n) from ag where not exists (select 1 from auth.users u where u.id = ag.id)),
  array[3, 4, 5],
  'A5 を消し、ブロックされた A6・通報された A7・14日たっていない N1 と N2 は残す'
);
select is(
  (select count(*)::integer from public.agent_sessions where id = '7b7b0000-0000-0000-0000-000000000005'),
  0,
  'A5 と N2 の会話は消える'
);
select is(
  (select count(*)::integer from auth.users where id = pg_temp.ag(9)),
  1,
  '話し相手だった架空の利用者（N2）は残る'
);
select is(
  (select count(*)::integer from public.agent_sessions
   where id in ('7b7b0000-0000-0000-0000-000000000001', '7b7b0000-0000-0000-0000-000000000002'))
  + (select count(*)::integer from public.blocks where blocked_id = pg_temp.ag(6))
  + (select count(*)::integer from public.reports where reported_id = pg_temp.ag(7)),
  4,
  '会話中の会話と、テスト用アカウントとの会話・ブロック・通報は残る'
);
select is(
  (select count(*)::integer from auth.users where id in (
     '7a7b0000-0000-0000-0000-000000000001', '7a7b0000-0000-0000-0000-000000000002',
     '7a7b0000-0000-0000-0000-000000000003', '7a7b0000-0000-0000-0000-000000000004')),
  4,
  '本物の利用者・テスト用アカウント・架空の宛先だけの人・審査用の印だけの人は、古くても消さない'
);

-- 会話が終われば、A1 も消せる
update public.agent_sessions set status = 'done' where id = '7b7b0000-0000-0000-0000-000000000001';
select is(public.retire_test_agents(), 1, '会話が終わった A1 を消す');
select is(
  (select array_agg(n order by n) from ag where exists (select 1 from auth.users u where u.id = ag.id)),
  array[2, 6, 7, 8, 9],
  '残るのは A2・A6・A7・N1・N2'
);
select is(public.retire_test_agents(), 0, '消せる人がいなければ何もしない');

-- ---------------------------------------------------------------------------
-- 後片付けで、入れ替えの定期実行も外れる
-- ---------------------------------------------------------------------------
select isnt(public.cleanup_test_agents(), null, '後片付けを呼ぶ');
select is(
  (select count(*)::integer from cron.job where jobname in ('sakini-test-agents', 'sakini-test-agents-retire')),
  0,
  '作成と入れ替えの定期実行が外れる'
);
select is(
  (select count(*)::integer from auth.users where id in (
     '7a7b0000-0000-0000-0000-000000000001', '7a7b0000-0000-0000-0000-000000000002')),
  2,
  '本物の利用者とテスト用アカウントは後片付けでも消えない'
);

select * from finish();
rollback;
