-- 本人らしさの評価が低い人に、質問票の見直しを勧める（設計判断 92）：
-- 今のあなたのAIが話した会話への評価だけを、新しいものから返す。質問票を直した後は返さない
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                        raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000', id::uuid, 'authenticated', 'authenticated', email, '', now(),
       '{"provider":"email","providers":["email"]}', '{}', now(), now()
from (values
  ('7b000001-0000-0000-0000-000000000001', 'likeness-me@example.com'),
  ('7b000002-0000-0000-0000-000000000002', 'likeness-b@example.com'),
  ('7b000003-0000-0000-0000-000000000003', 'likeness-c@example.com'),
  ('7b000004-0000-0000-0000-000000000004', 'likeness-d@example.com'),
  ('7b000005-0000-0000-0000-000000000005', 'likeness-e@example.com'),
  ('7b000006-0000-0000-0000-000000000006', 'likeness-f@example.com')
) as u(id, email);
update public.profiles set status = 'active', answers_updated_at = '2026-11-09 12:00:00+09'
where user_id in (select id from auth.users where email like 'likeness-%@example.com');

-- 本人のあなたのAI：前の版（質問票を直す前）と今の版。お相手 B にも今の版がある
insert into public.agent_personas (id, user_id, version, persona_text, is_active, generator_name,
                                   generator_version, created_at)
values
  ('7b9e0001-0000-0000-0000-000000000001', '7b000001-0000-0000-0000-000000000001', 1, '前の人物像', false,
   'template', 'test', '2026-11-01 12:00:00+09'),
  ('7b9e0002-0000-0000-0000-000000000002', '7b000001-0000-0000-0000-000000000001', 2, '今の人物像', true,
   'template', 'test', '2026-11-10 12:00:00+09'),
  ('7b9e0003-0000-0000-0000-000000000003', '7b000002-0000-0000-0000-000000000002', 1, 'B の人物像', true,
   'template', 'test', '2026-11-10 12:00:00+09');

-- 会話：E とは前の版の AI が話した。B・C・D・F とは今の版（本人が A の側のときも B の側のときもある）
insert into public.agent_sessions (id, user_a, user_b, persona_a_id, persona_b_id, engine_name,
                                   engine_version, status)
values
  ('7b5e0001-0000-0000-0000-000000000001', '7b000001-0000-0000-0000-000000000001',
   '7b000005-0000-0000-0000-000000000005', '7b9e0001-0000-0000-0000-000000000001', null, 'mock', 'test', 'done'),
  ('7b5e0002-0000-0000-0000-000000000002', '7b000002-0000-0000-0000-000000000002',
   '7b000001-0000-0000-0000-000000000001', '7b9e0003-0000-0000-0000-000000000003',
   '7b9e0002-0000-0000-0000-000000000002', 'mock', 'test', 'done'),
  ('7b5e0003-0000-0000-0000-000000000003', '7b000001-0000-0000-0000-000000000001',
   '7b000003-0000-0000-0000-000000000003', '7b9e0002-0000-0000-0000-000000000002', null, 'mock', 'test', 'done'),
  ('7b5e0004-0000-0000-0000-000000000004', '7b000004-0000-0000-0000-000000000004',
   '7b000001-0000-0000-0000-000000000001', null, '7b9e0002-0000-0000-0000-000000000002', 'mock', 'test', 'done'),
  ('7b5e0005-0000-0000-0000-000000000005', '7b000001-0000-0000-0000-000000000001',
   '7b000006-0000-0000-0000-000000000006', '7b9e0002-0000-0000-0000-000000000002', null, 'mock', 'test', 'done');

-- 本人の評価：前の版の AI への 1（いちばん新しいが数えない）、今の版への 2・3・4、まだ返事していないもの。
-- お相手 B の評価 5 は、本人には返さない
insert into public.proposals (session_id, user_id, counterpart_id, status, likeness_rating, expires_at,
                              responded_at)
values
  ('7b5e0001-0000-0000-0000-000000000001', '7b000001-0000-0000-0000-000000000001',
   '7b000005-0000-0000-0000-000000000005', 'declined', 1, '2026-11-30 21:00:00+09', '2026-11-20 08:00:00+09'),
  ('7b5e0002-0000-0000-0000-000000000002', '7b000001-0000-0000-0000-000000000001',
   '7b000002-0000-0000-0000-000000000002', 'declined', 2, '2026-11-30 21:00:00+09', '2026-11-15 08:00:00+09'),
  ('7b5e0003-0000-0000-0000-000000000003', '7b000001-0000-0000-0000-000000000001',
   '7b000003-0000-0000-0000-000000000003', 'accepted', 3, '2026-11-30 21:00:00+09', '2026-11-16 08:00:00+09'),
  ('7b5e0004-0000-0000-0000-000000000004', '7b000001-0000-0000-0000-000000000001',
   '7b000004-0000-0000-0000-000000000004', 'declined', 4, '2026-11-30 21:00:00+09', '2026-11-17 08:00:00+09'),
  ('7b5e0005-0000-0000-0000-000000000005', '7b000001-0000-0000-0000-000000000001',
   '7b000006-0000-0000-0000-000000000006', 'pending', null, '2026-11-30 21:00:00+09', null),
  ('7b5e0002-0000-0000-0000-000000000002', '7b000002-0000-0000-0000-000000000002',
   '7b000001-0000-0000-0000-000000000001', 'accepted', 5, '2026-11-30 21:00:00+09', '2026-11-18 08:00:00+09');

set local role authenticated;
set local request.jwt.claims to '{"sub":"7b000001-0000-0000-0000-000000000001","role":"authenticated"}';

select results_eq(
  $$select likeness_rating::int from public.my_recent_likeness_ratings(3)$$,
  $$values (4), (3), (2)$$,
  '今のあなたのAIが話した会話への評価を、新しいものから返す（前の版の AI への評価、返事前のもの、お相手の評価は返さない）'
);
select results_eq(
  $$select likeness_rating::int from public.my_recent_likeness_ratings(2)$$,
  $$values (4), (3)$$,
  '件数を指定できる'
);
select is(
  (select count(*)::int from public.my_recent_likeness_ratings(100)),
  3,
  '件数の上限（10）を超えて指定しても、ある分だけ返す'
);

set local request.jwt.claims to '{"sub":"7b000002-0000-0000-0000-000000000002","role":"authenticated"}';
select results_eq(
  $$select likeness_rating::int from public.my_recent_likeness_ratings()$$,
  $$values (5)$$,
  'お相手には、お相手自身の評価だけを返す'
);
reset role;

-- 質問票を直した後（あなたのAIを作り直す前）は返さない
update public.profiles set answers_updated_at = '2026-11-21 12:00:00+09'
where user_id = '7b000001-0000-0000-0000-000000000001';
set local role authenticated;
set local request.jwt.claims to '{"sub":"7b000001-0000-0000-0000-000000000001","role":"authenticated"}';
select is(
  (select count(*)::int from public.my_recent_likeness_ratings()),
  0,
  '質問票を直した後は、あなたのAIを作り直すまで返さない（直した人に続けて勧めない）'
);
reset role;

set local role anon;
select throws_ok(
  $$select * from public.my_recent_likeness_ratings()$$,
  '42501',
  null,
  'ログインしていない人は呼べない'
);
reset role;

select * from finish();
rollback;
