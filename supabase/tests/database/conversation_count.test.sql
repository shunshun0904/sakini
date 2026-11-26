-- ホームの「AIが話したお相手」の数（設計判断 126）：話し終えた会話だけを数える。さがすで選ばれて話した会話は、
-- AIマッチングになるまで数えない（選ばれた側には知らせない。設計判断 122）。数は本人の分だけで、ログインしていない人は呼べない
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

-- 利用者：A（本人）と、お相手の B・C・D・E・F
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                        raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000', id::uuid, 'authenticated', 'authenticated', email, '', now(),
       '{"provider":"email","providers":["email"]}', '{}', now(), now()
from (values
  ('c1000000-0000-0000-0000-00000000000a', 'count-a@example.com'),
  ('c1000000-0000-0000-0000-00000000000b', 'count-b@example.com'),
  ('c1000000-0000-0000-0000-00000000000c', 'count-c@example.com'),
  ('c1000000-0000-0000-0000-00000000000d', 'count-d@example.com'),
  ('c1000000-0000-0000-0000-00000000000e', 'count-e@example.com'),
  ('c1000000-0000-0000-0000-00000000000f', 'count-f@example.com')
) as u(id, email);

insert into public.agent_sessions (id, user_a, user_b, engine_name, engine_version, status, run_date)
values
  -- 1. 毎晩の会話（話し終えた。AIマッチングにはならなかった）→ A も B も数える
  ('c2000000-0000-0000-0000-000000000001', 'c1000000-0000-0000-0000-00000000000a',
   'c1000000-0000-0000-0000-00000000000b', 'mock', '0.1.0', 'done', current_date),
  -- 2. 話している途中 → 数えない
  ('c2000000-0000-0000-0000-000000000002', 'c1000000-0000-0000-0000-00000000000a',
   'c1000000-0000-0000-0000-00000000000c', 'mock', '0.1.0', 'running', current_date),
  -- 3. D が A を選んで話した（AIマッチングにならなかった）→ 選ばれた A には数えない。選んだ D には数える
  ('c2000000-0000-0000-0000-000000000003', 'c1000000-0000-0000-0000-00000000000d',
   'c1000000-0000-0000-0000-00000000000a', 'mock', '0.1.0', 'done', current_date),
  -- 4. A が E を選んで話した → 選んだ A には数える。選ばれた E には数えない
  ('c2000000-0000-0000-0000-000000000004', 'c1000000-0000-0000-0000-00000000000a',
   'c1000000-0000-0000-0000-00000000000e', 'mock', '0.1.0', 'done', current_date),
  -- 5. F が A を選んで話し、AIマッチングになった → A にも数える
  ('c2000000-0000-0000-0000-000000000005', 'c1000000-0000-0000-0000-00000000000f',
   'c1000000-0000-0000-0000-00000000000a', 'mock', '0.1.0', 'done', current_date);

insert into public.picks (picker_id, target_id, status, session_id)
values
  ('c1000000-0000-0000-0000-00000000000d', 'c1000000-0000-0000-0000-00000000000a', 'scheduled',
   'c2000000-0000-0000-0000-000000000003'),
  ('c1000000-0000-0000-0000-00000000000a', 'c1000000-0000-0000-0000-00000000000e', 'scheduled',
   'c2000000-0000-0000-0000-000000000004'),
  ('c1000000-0000-0000-0000-00000000000f', 'c1000000-0000-0000-0000-00000000000a', 'scheduled',
   'c2000000-0000-0000-0000-000000000005');

insert into public.proposals (session_id, user_id, counterpart_id, status, expires_at)
values
  ('c2000000-0000-0000-0000-000000000005', 'c1000000-0000-0000-0000-00000000000a',
   'c1000000-0000-0000-0000-00000000000f', 'pending', now() + interval '3 days'),
  ('c2000000-0000-0000-0000-000000000005', 'c1000000-0000-0000-0000-00000000000f',
   'c1000000-0000-0000-0000-00000000000a', 'pending', now() + interval '3 days');

-- 本人として数える
create function pg_temp.count_as(p_user uuid) returns integer language plpgsql as $$
declare v integer;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  v := public.my_conversation_count();
  execute 'reset role';
  return v;
end;
$$;

select is(
  pg_temp.count_as('c1000000-0000-0000-0000-00000000000a'), 3,
  'A：毎晩の会話・自分で選んだ会話・選ばれて AIマッチングになった会話を数え、途中の会話と、選ばれて AIマッチングにならなかった会話は数えない'
);
select is(pg_temp.count_as('c1000000-0000-0000-0000-00000000000b'), 1, 'B：毎晩の会話を数える');
select is(pg_temp.count_as('c1000000-0000-0000-0000-00000000000c'), 0, 'C：話している途中の会話は数えない');
select is(pg_temp.count_as('c1000000-0000-0000-0000-00000000000d'), 1, 'D：自分で選んだ会話は、AIマッチングにならなくても数える');
select is(
  pg_temp.count_as('c1000000-0000-0000-0000-00000000000e'), 0,
  'E：選ばれて話した会話は、AIマッチングになるまで数えない（選ばれたことを知らせない。設計判断 122）'
);
select is(pg_temp.count_as('c1000000-0000-0000-0000-00000000000f'), 1, 'F：自分で選んで AIマッチングになった会話を数える');

-- 会話そのもの（お相手・中身）は、これまでどおり AIマッチングになるまで読めない
set local role authenticated;
set local request.jwt.claims to '{"sub":"c1000000-0000-0000-0000-00000000000b","role":"authenticated"}';
select is(
  (select count(*)::int from public.agent_sessions),
  0,
  '数は分かっても、AIマッチングになっていない会話の中身とお相手は読めない'
);
reset role;

set local role anon;
select throws_ok($$ select public.my_conversation_count() $$, '42501', null, 'ログインしていない人は呼べない');
reset role;

select * from finish();
rollback;
