-- 挙動テスト用の架空の利用者（設計判断 139）：1人分がそろい、上限で止まり、利用者からは呼べず、
-- 後片付けで全部消える
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

-- ---------------------------------------------------------------------------
-- 権限と定期実行
-- ---------------------------------------------------------------------------
select ok(
  not has_function_privilege('anon', 'public.create_test_agent(integer)', 'execute')
  and not has_function_privilege('authenticated', 'public.create_test_agent(integer)', 'execute')
  and not has_function_privilege('service_role', 'public.create_test_agent(integer)', 'execute'),
  'create_test_agent は anon・authenticated・service_role から実行できない'
);
select ok(
  not has_function_privilege('anon', 'public.cleanup_test_agents()', 'execute')
  and not has_function_privilege('authenticated', 'public.cleanup_test_agents()', 'execute')
  and not has_function_privilege('service_role', 'public.cleanup_test_agents()', 'execute'),
  'cleanup_test_agents は anon・authenticated・service_role から実行できない'
);
select ok(
  (select prosecdef and proconfig @> array['search_path=""'] from pg_proc
   where oid = 'public.create_test_agent(integer)'::regprocedure),
  'create_test_agent は security definer で search_path が空'
);
select is(
  pg_get_function_arguments('public.create_test_agent(integer)'::regprocedure),
  'p_limit integer DEFAULT 100',
  '上限の既定は100人（20261206120000_test_agents_limit_100.sql で84人から上げた）'
);

set local role authenticated;
select throws_ok($$ select public.create_test_agent() $$, '42501', null,
                 'authenticated は架空の利用者を作れない');
select throws_ok($$ select public.cleanup_test_agents() $$, '42501', null,
                 'authenticated は後片付けを呼べない');
reset role;

select results_eq(
  $$ select schedule, command from cron.job where jobname = 'sakini-test-agents' $$,
  $$ values ('5 1-23/2 * * *'::text, 'select public.create_test_agent()'::text) $$,
  '日本時間の偶数時の5分（UTC の奇数時の5分）に1人ずつ作る定期実行がある'
);
select is(current_setting('cron.timezone'), 'GMT', 'pg_cron は GMT（UTC）で動く');

-- ---------------------------------------------------------------------------
-- 1人作ると、必要なものがそろう
-- ---------------------------------------------------------------------------
-- ローカルに残っている架空の利用者があっても結果が変わらないよう消す（最後に rollback する）
delete from auth.users where email like 'success+sakini-test-agent-%@simulator.amazonses.com';

-- 本物の利用者（後片付けで消えないことを確かめる）
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                        raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
values ('00000000-0000-0000-0000-000000000000', '7a7a0000-0000-0000-0000-000000000001',
        'authenticated', 'authenticated', 'real-member@example.com', '', now(),
        '{"provider":"email","providers":["email"]}', '{}', now(), now());

create temporary table first_agent as select public.create_test_agent() as id;

select is(
  (select email from auth.users where id = (select id from first_agent)),
  'success+sakini-test-agent-001@simulator.amazonses.com',
  'メールは SES のテスト用の宛先で、3桁の通し番号'
);
select ok(
  (select instance_id = '00000000-0000-0000-0000-000000000000' and aud = 'authenticated'
          and role = 'authenticated' and encrypted_password = '' and email_confirmed_at is not null
          and raw_app_meta_data = '{"provider":"email","providers":["email"]}'::jsonb
          and raw_user_meta_data = '{}'::jsonb
          and confirmation_token = '' and recovery_token = '' and email_change_token_new = ''
          and email_change = '' and email_change_token_current = '' and phone_change = ''
          and phone_change_token = '' and reauthentication_token = ''
   from auth.users where id = (select id from first_agent)),
  'auth.users の列がそろい、トークンの列は空文字（NULL でない）'
);
select ok(
  (select p.status = 'active' and p.display_name is not null and p.gender is not null
          and p.seeking_gender is not null and p.prefecture is not null
          and p.birth_date is not null and p.consented_at is not null
          and p.terms_version = private.test_agent_definitions()->>'terms_version'
          and p.questionnaire_completed_at is not null and p.age_verified_at is not null
          and not p.email_notifications and not p.push_notifications
          and p.last_active_at > now() - interval '1 minute'
   from public.profiles p where p.user_id = (select id from first_agent)),
  'profiles が利用中の状態になり、規約の版は今の版、通知は止めてある'
);
select is(
  (select role from public.review_accounts where user_id = (select id from first_agent)),
  'counterpart',
  '運営が作る架空のお相手（counterpart）として載る'
);
select is(
  (select array_agg(q->>'id' order by q->>'id')
   from jsonb_array_elements(private.test_agent_definitions()->'questionnaire'->'steps') s(step),
        jsonb_array_elements(s.step->'questions') q
   where ((q->>'required')::boolean or q->>'type' <> 'text')
     and not exists (select 1 from public.questionnaire_answers a
                     where a.user_id = (select id from first_agent) and a.question_id = q->>'id')),
  null,
  '必須の設問と、自由記述でない設問のすべてに答えている'
);
select ok(
  (select a.answer = to_jsonb(p.display_name) from public.questionnaire_answers a
   join public.profiles p on p.user_id = a.user_id
   where a.user_id = (select id from first_agent) and a.question_id = 'display_name')
  and (select a.answer = to_jsonb(p.gender::text) from public.questionnaire_answers a
       join public.profiles p on p.user_id = a.user_id
       where a.user_id = (select id from first_agent) and a.question_id = 'gender'),
  '名前と性別は、回答と profiles で同じ'
);
select ok(
  (select is_active and generator_name = 'test-seed' and generator_version = '2' and version = 1
          and persona_text like (select display_name from public.profiles
                                 where user_id = (select id from first_agent)) || 'さんの代わりに話すAIです。%'
          and hard_constraints ? 'age_range' and style ? 'values'
   from public.agent_personas where user_id = (select id from first_agent)),
  '有効な人物像が1つある（型どおりの人物像の生成と同じ形。段階が入るようになった版 2）'
);
select is(
  (select style->>'strictness' from public.agent_personas
   where user_id = (select id from first_agent) and is_active),
  (select answer #>> '{}' from public.questionnaire_answers
   where user_id = (select id from first_agent) and question_id = 'strictness'),
  '人物像の話し方（style）に、答えた段階（strictness）が入る（設計判断 230）'
);
select ok(not public.persona_is_stale((select id from first_agent)), '人物像は質問票より新しい');
select is(
  (select count(*)::integer from public.list_matching_candidates()
   where user_id = (select id from first_agent)),
  0,
  '本物の利用者の日次バッチの対象にならない'
);

-- ---------------------------------------------------------------------------
-- 上限で止まる（試しやすいよう、上限を3人にする）
-- ---------------------------------------------------------------------------
select isnt(public.create_test_agent(3), null, '2人目を作る');
select isnt(public.create_test_agent(3), null, '3人目を作る');
select is(public.create_test_agent(3), null, '上限に達したら何もしない');
select is(
  (select count(*)::integer from auth.users
   where email like 'success+sakini-test-agent-%@simulator.amazonses.com'),
  3,
  '上限の人数で止まる'
);

-- ---------------------------------------------------------------------------
-- 多く作っても、どの回答も定義と分布の範囲に収まる
-- ---------------------------------------------------------------------------
select count(public.create_test_agent(40)) from generate_series(1, 37);
create temporary table agents as
select p.*, extract(year from age((now() at time zone 'Asia/Tokyo')::date, p.birth_date))::integer as years
from public.profiles p
join auth.users u on u.id = p.user_id
where u.email like 'success+sakini-test-agent-%@simulator.amazonses.com';

select is((select count(*)::integer from agents), 40, '40人そろう');
select is(
  (select count(distinct u.email)::integer from auth.users u
   where u.email like 'success+sakini-test-agent-%@simulator.amazonses.com'),
  40,
  'メールの通し番号は重ならない'
);
select ok((select bool_and(years between 20 and 45) from agents), '年齢は20〜45歳');
select ok(
  (select bool_and((a.answer->>'min')::integer between greatest(18, g.years - 10) and greatest(18, g.years - 3)
                   and (a.answer->>'max')::integer between least(70, g.years + 3) and least(70, g.years + 10))
   from agents g join public.questionnaire_answers a
     on a.user_id = g.user_id and a.question_id = 'partner_age_range'),
  'お相手の年齢の幅は、自分から下に3〜10歳・上に3〜10歳'
);
select ok(
  (select bool_and(a.answer ? g.prefecture)
   from agents g join public.questionnaire_answers a
     on a.user_id = g.user_id and a.question_id = 'partner_prefectures'),
  'お相手の居住地には、自分の住む県が入る'
);
select ok(
  (select bool_and(case q->>'type'
            when 'single' then exists (select 1 from jsonb_array_elements(q->'options') o
                                       where o->>'value' = a.answer #>> '{}')
            when 'multi' then jsonb_array_length(a.answer)
                                between coalesce((q->>'minSelected')::integer, 1)
                                    and coalesce((q->>'maxSelected')::integer, 99)
              and not exists (select 1 from jsonb_array_elements_text(a.answer) v
                              where not exists (select 1 from jsonb_array_elements(q->'options') o
                                                where o->>'value' = v))
            when 'boolean' then jsonb_typeof(a.answer) = 'boolean'
            when 'text' then char_length(a.answer #>> '{}')
                               between coalesce((q->>'minLength')::integer, 1)
                                   and coalesce((q->>'maxLength')::integer, 10000)
            else true end)
   from agents g
   join public.questionnaire_answers a on a.user_id = g.user_id
   join (select q from jsonb_array_elements(private.test_agent_definitions()->'questionnaire'->'steps') s(step),
                       jsonb_array_elements(s.step->'questions') q) d on d.q->>'id' = a.question_id),
  '選ぶ設問は定義の選択肢から、数は minSelected〜maxSelected、自由記述は字数の範囲に収まる'
);
select is(
  (select count(*)::integer from agents g
   join public.questionnaire_answers a on a.user_id = g.user_id and a.question_id = 'strictness'
   join public.agent_personas ap on ap.user_id = g.user_id and ap.is_active
   where ap.style->>'strictness' = a.answer #>> '{}' and ap.generator_version = '2'),
  40,
  '40人とも段階に答え、人物像の段階は答えた段階と同じ'
);

-- ---------------------------------------------------------------------------
-- 段階が入る前に作った人物像を直す（20261218100000_test_agent_strictness_style.sql。設計判断 230）
-- ---------------------------------------------------------------------------
select ok(
  not has_function_privilege('anon', 'private.add_test_agent_strictness()', 'execute')
  and not has_function_privilege('authenticated', 'private.add_test_agent_strictness()', 'execute')
  and not has_function_privilege('service_role', 'private.add_test_agent_strictness()', 'execute'),
  'add_test_agent_strictness は anon・authenticated・service_role から実行できない'
);
select is(private.add_test_agent_strictness(), 0, '段階の入った人物像だけなら、直す人はいない');

-- 1人目の人物像を、前の関数で作った形（段階なし・版 1）にする
select count(public.create_persona_version(
  ap.user_id, ap.persona_text, ap.hard_constraints, ap.style - 'strictness', 'test-seed', '1'))
from public.agent_personas ap
where ap.user_id = (select id from first_agent) and ap.is_active;
create temporary table old_persona as
select * from public.agent_personas where user_id = (select id from first_agent) and is_active;

select is(private.add_test_agent_strictness(), 1, '段階のない test-seed の人物像を、1人分直す');
select ok(
  (select ap.generator_name = 'test-seed' and ap.generator_version = '2' and ap.version = o.version + 1
          and ap.persona_text = o.persona_text and ap.hard_constraints = o.hard_constraints
          and ap.style - 'strictness' = o.style
          and ap.style->>'strictness' = (select a.answer #>> '{}' from public.questionnaire_answers a
                                         where a.user_id = ap.user_id and a.question_id = 'strictness')
   from public.agent_personas ap join old_persona o on o.user_id = ap.user_id
   where ap.is_active),
  '新しい版は段階が増えただけで、人物像の文・譲れない条件・ほかの話し方はそのまま'
);
select is(private.add_test_agent_strictness(), 0, 'もう一度呼んでも、直す人はいない');

-- ワーカーが作った人物像（test-seed でない）は直さない
select count(public.create_persona_version(
  ap.user_id, ap.persona_text, ap.hard_constraints, ap.style - 'strictness', 'template', '0.1.0'))
from public.agent_personas ap
where ap.user_id = (select id from first_agent) and ap.is_active;
select is(private.add_test_agent_strictness(), 0, 'test-seed でない人物像は直さない');

-- 答えが質問票の選択肢にない値なら、段階を入れない
update public.questionnaire_answers set answer = '"unknown"'::jsonb
where user_id = (select id from first_agent) and question_id = 'strictness';
select count(public.create_persona_version(
  ap.user_id, ap.persona_text, ap.hard_constraints, ap.style - 'strictness', 'test-seed', '1'))
from public.agent_personas ap
where ap.user_id = (select id from first_agent) and ap.is_active;
select is(private.add_test_agent_strictness(), 0, '選択肢にない段階は入れない');

-- ---------------------------------------------------------------------------
-- 後片付けで全部消え、定期実行も外れる
-- ---------------------------------------------------------------------------
create temporary table agent_ids as select user_id from agents;

-- 会話や提案があっても消える
insert into public.agent_sessions (user_a, user_b, engine_name, engine_version)
select (select min(user_id::text)::uuid from agent_ids), (select max(user_id::text)::uuid from agent_ids),
       'mock', '0';

select is(public.cleanup_test_agents(), 40, '消した人数を返す');
select is(
  (select count(*)::integer from auth.users
   where email like 'success+sakini-test-agent-%@simulator.amazonses.com'),
  0,
  'auth.users から消える'
);
select is(
  (select count(*)::integer from public.profiles where user_id in (select user_id from agent_ids))
  + (select count(*)::integer from public.questionnaire_answers where user_id in (select user_id from agent_ids))
  + (select count(*)::integer from public.agent_personas where user_id in (select user_id from agent_ids))
  + (select count(*)::integer from public.review_accounts where user_id in (select user_id from agent_ids))
  + (select count(*)::integer from public.agent_sessions
     where user_a in (select user_id from agent_ids) or user_b in (select user_id from agent_ids)),
  0,
  'profiles・質問票・人物像・審査用の印・会話も残らない'
);
select is((select count(*)::integer from cron.job where jobname = 'sakini-test-agents'), 0,
          '定期実行が外れる');
select is((select count(*)::integer from auth.users where email = 'real-member@example.com'), 1,
          '本物の利用者は消えない');
select is(public.cleanup_test_agents(), 0, 'もう一度呼んでも何も起きない');

select * from finish();
rollback;
