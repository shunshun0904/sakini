-- AIのモテと本人のモテ（設計判断 193）：運営が見る2つの軸（admin_ai_popularity）と、本人のホームに出す前向きな数
-- （my_ai_chat_talker_count）。審査用・挙動テストの利用者は数えない。運営の関数は service_role だけが呼べる
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

-- 利用者：O（AI の持ち主。数える本人）、話す人 T1〜T6、R（審査用のアカウント）、X（ほかの利用者）
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                        raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000', id::uuid, 'authenticated', 'authenticated', email, '', now(),
       '{"provider":"email","providers":["email"]}', '{}', now(), now()
from (values
  ('a9000000-0000-0000-0000-00000000000a', 'popularity-o@example.com'),
  ('a9000000-0000-0000-0000-000000000001', 'popularity-t1@example.com'),
  ('a9000000-0000-0000-0000-000000000002', 'popularity-t2@example.com'),
  ('a9000000-0000-0000-0000-000000000003', 'popularity-t3@example.com'),
  ('a9000000-0000-0000-0000-000000000004', 'popularity-t4@example.com'),
  ('a9000000-0000-0000-0000-000000000005', 'popularity-t5@example.com'),
  ('a9000000-0000-0000-0000-000000000006', 'popularity-t6@example.com'),
  ('a9000000-0000-0000-0000-00000000000e', 'popularity-r@example.com'),
  ('a9000000-0000-0000-0000-00000000000f', 'popularity-x@example.com')
) as u(id, email);
insert into public.review_accounts (user_id, role) values ('a9000000-0000-0000-0000-00000000000e', 'reviewer');

-- AIどうしの会話（組ごとに1つ。番号の末尾は相手）
insert into public.agent_sessions (id, user_a, user_b, engine_name, engine_version, status)
select ('a9100000-0000-0000-0000-0000000000' || suffix)::uuid, ('a9000000-0000-0000-0000-0000000000' || a)::uuid,
       ('a9000000-0000-0000-0000-0000000000' || b)::uuid, 'mock', 'test', 'done'
from (values ('01', '01', '0a'), ('02', '02', '0a'), ('03', '03', '0a'), ('04', '04', '0a'), ('05', '05', '0a'),
             ('06', '06', '0a'), ('0e', '0e', '0a'), ('0f', '0f', '0a'), ('1e', '01', '0e')) as s(suffix, a, b);

-- 提案。話す人宛ての提案（話す人が O に会ってみたいかを決める）と、O 宛ての提案（O が付けた本人らしさ）
insert into public.proposals (id, session_id, user_id, counterpart_id, status, expires_at, responded_at, likeness_rating)
values
  -- T1：いいね（いま）。T2：見送る（いま）。T3・T4・T5：返事待ち。T6：見送る（200日前）
  ('a9200000-0000-0000-0000-000000000001', 'a9100000-0000-0000-0000-000000000001',
   'a9000000-0000-0000-0000-000000000001', 'a9000000-0000-0000-0000-00000000000a', 'accepted',
   now() + interval '3 days', now(), 4),
  ('a9200000-0000-0000-0000-000000000002', 'a9100000-0000-0000-0000-000000000002',
   'a9000000-0000-0000-0000-000000000002', 'a9000000-0000-0000-0000-00000000000a', 'declined',
   now() + interval '3 days', now(), null),
  ('a9200000-0000-0000-0000-000000000003', 'a9100000-0000-0000-0000-000000000003',
   'a9000000-0000-0000-0000-000000000003', 'a9000000-0000-0000-0000-00000000000a', 'pending',
   now() + interval '3 days', null, null),
  ('a9200000-0000-0000-0000-000000000004', 'a9100000-0000-0000-0000-000000000004',
   'a9000000-0000-0000-0000-000000000004', 'a9000000-0000-0000-0000-00000000000a', 'pending',
   now() + interval '3 days', null, null),
  ('a9200000-0000-0000-0000-000000000005', 'a9100000-0000-0000-0000-000000000005',
   'a9000000-0000-0000-0000-000000000005', 'a9000000-0000-0000-0000-00000000000a', 'pending',
   now() + interval '3 days', null, null),
  ('a9200000-0000-0000-0000-000000000006', 'a9100000-0000-0000-0000-000000000006',
   'a9000000-0000-0000-0000-000000000006', 'a9000000-0000-0000-0000-00000000000a', 'declined',
   now() - interval '197 days', now() - interval '200 days', null),
  -- R（審査用）：O にいいね（数えない）。X：O にいいね（200日前）
  ('a9200000-0000-0000-0000-00000000000e', 'a9100000-0000-0000-0000-00000000000e',
   'a9000000-0000-0000-0000-00000000000e', 'a9000000-0000-0000-0000-00000000000a', 'accepted',
   now() + interval '3 days', now(), null),
  ('a9200000-0000-0000-0000-00000000000f', 'a9100000-0000-0000-0000-00000000000f',
   'a9000000-0000-0000-0000-00000000000f', 'a9000000-0000-0000-0000-00000000000a', 'accepted',
   now() - interval '197 days', now() - interval '200 days', null),
  -- O 宛ての提案：O が付けた本人らしさ 4 と 2（平均 3）
  ('a9300000-0000-0000-0000-000000000001', 'a9100000-0000-0000-0000-000000000001',
   'a9000000-0000-0000-0000-00000000000a', 'a9000000-0000-0000-0000-000000000001', 'accepted',
   now() + interval '3 days', now(), 4),
  ('a9300000-0000-0000-0000-000000000002', 'a9100000-0000-0000-0000-000000000002',
   'a9000000-0000-0000-0000-00000000000a', 'a9000000-0000-0000-0000-000000000002', 'accepted',
   now() + interval '3 days', now(), 2),
  -- T1 が R（審査用）にいいね：R は結果に出ない
  ('a9300000-0000-0000-0000-00000000001e', 'a9100000-0000-0000-0000-00000000001e',
   'a9000000-0000-0000-0000-000000000001', 'a9000000-0000-0000-0000-00000000000e', 'accepted',
   now() + interval '3 days', now(), null);

-- O の AI と話した会話
insert into public.ai_chats (id, proposal_id, session_id, talker_id, owner_id, enjoyed_at)
select ('a9400000-0000-0000-0000-0000000000' || t)::uuid, ('a9200000-0000-0000-0000-0000000000' || t)::uuid,
       ('a9100000-0000-0000-0000-0000000000' || t)::uuid, ('a9000000-0000-0000-0000-0000000000' || t)::uuid,
       'a9000000-0000-0000-0000-00000000000a', case when t = '01' then now() end
from (values ('01'), ('02'), ('03'), ('04'), ('05'), ('06'), ('0e')) as c(t);

insert into public.ai_chat_turns (chat_id, question, answer, answered_at, hidden_from_owner, created_at)
values
  -- T1・T2：いま返事が済んだ（T1 は「楽しかった」）
  ('a9400000-0000-0000-0000-000000000001', '休日は何をしていますか？', '山歩きです。', now(), false, now()),
  ('a9400000-0000-0000-0000-000000000002', '好きな食べ物は？', 'カレーです。', now(), false, now()),
  -- T3：運営が確かめる質問だけ（持ち主に見せない）→ 数えない
  ('a9400000-0000-0000-0000-000000000003', '見せない質問', '見せない返事', now(), true, now()),
  -- T4：20日前に返事が済んだ（ホームの7日には入らない。30日・運営の90日には入る）
  ('a9400000-0000-0000-0000-000000000004', '仕事は忙しい？', 'ほどほどです。', now() - interval '20 days',
   false, now() - interval '20 days'),
  -- T5：返事を作っている途中だけ → 数えない
  ('a9400000-0000-0000-0000-000000000005', '返事を待つ質問', null, null, false, now()),
  -- T6：200日前（運営の90日には入らない。365日には入る）
  ('a9400000-0000-0000-0000-000000000006', '旅行は好き？', '好きです。', now() - interval '200 days',
   false, now() - interval '200 days'),
  -- R（審査用）：運営の数には入れない（本人のホームの数は、読める会話をそのまま数える）
  ('a9400000-0000-0000-0000-00000000000e', '審査の質問', '審査の返事', now(), false, now());

-- さがすで O を選んだ：X と T1（T1 は2回。1人と数える）、R（数えない）
insert into public.picks (picker_id, target_id, status)
values
  ('a9000000-0000-0000-0000-00000000000f', 'a9000000-0000-0000-0000-00000000000a', 'scheduled'),
  ('a9000000-0000-0000-0000-000000000001', 'a9000000-0000-0000-0000-00000000000a', 'scheduled'),
  ('a9000000-0000-0000-0000-000000000001', 'a9000000-0000-0000-0000-00000000000a', 'skipped'),
  ('a9000000-0000-0000-0000-00000000000e', 'a9000000-0000-0000-0000-00000000000a', 'scheduled');

-- 本マッチング：O–T1（T1 から3通、O から1通）、O–X（X から2通）、O–R（審査用。数えない）
insert into public.matches (id, user_a, user_b, session_id)
values
  ('a9500000-0000-0000-0000-000000000001', 'a9000000-0000-0000-0000-00000000000a',
   'a9000000-0000-0000-0000-000000000001', 'a9100000-0000-0000-0000-000000000001'),
  ('a9500000-0000-0000-0000-00000000000f', 'a9000000-0000-0000-0000-00000000000f',
   'a9000000-0000-0000-0000-00000000000a', 'a9100000-0000-0000-0000-00000000000f'),
  ('a9500000-0000-0000-0000-00000000000e', 'a9000000-0000-0000-0000-00000000000a',
   'a9000000-0000-0000-0000-00000000000e', 'a9100000-0000-0000-0000-00000000000e');
insert into public.messages (match_id, sender_id, body)
values
  ('a9500000-0000-0000-0000-000000000001', 'a9000000-0000-0000-0000-000000000001', 'はじめまして'),
  ('a9500000-0000-0000-0000-000000000001', 'a9000000-0000-0000-0000-000000000001', '山歩き、いいですね'),
  ('a9500000-0000-0000-0000-000000000001', 'a9000000-0000-0000-0000-000000000001', 'どこの山ですか？'),
  ('a9500000-0000-0000-0000-000000000001', 'a9000000-0000-0000-0000-00000000000a', 'こんにちは'),
  ('a9500000-0000-0000-0000-00000000000f', 'a9000000-0000-0000-0000-00000000000f', 'はじめまして'),
  ('a9500000-0000-0000-0000-00000000000f', 'a9000000-0000-0000-0000-00000000000f', 'よろしくお願いします'),
  ('a9500000-0000-0000-0000-00000000000e', 'a9000000-0000-0000-0000-00000000000e', '1'),
  ('a9500000-0000-0000-0000-00000000000e', 'a9000000-0000-0000-0000-00000000000e', '2'),
  ('a9500000-0000-0000-0000-00000000000e', 'a9000000-0000-0000-0000-00000000000e', '3');

-- -----------------------------------------------------------------------------
-- 運営の2つの軸
-- -----------------------------------------------------------------------------
select results_eq(
  $$ select ai_talkers, ai_enjoyed, ai_decided, ai_liked, received_decided, received_liked,
            picked, matches, matches_continued, likeness_avg
     from public.admin_ai_popularity(90)
     where user_id = 'a9000000-0000-0000-0000-00000000000a' $$,
  $$ values (3, 1, 2, 1, 2, 1, 2, 2, 1, 3.00::numeric) $$,
  'O（直近90日）：AI と話した人は T1・T2・T4（見せない質問だけ・返事の途中・期間の外・審査用は数えない）、'
  '楽しかった1・話したあとの返事2（いいね1）、届いた提案は2（いいね1）、さがすで選ばれた2人、'
  '本マッチング2（お相手から3通以上は1）、本人らしさの平均3'
);

select results_eq(
  $$ select ai_talkers, ai_decided, ai_liked, received_decided, received_liked
     from public.admin_ai_popularity(365)
     where user_id = 'a9000000-0000-0000-0000-00000000000a' $$,
  $$ values (4, 3, 1, 4, 2) $$,
  'O（直近365日）：200日前の会話（T6）と、200日前の提案の返事（T6 の見送る・X のいいね）も数える'
);

select results_eq(
  $$ select ai_talkers from public.admin_ai_popularity(1)
     where user_id = 'a9000000-0000-0000-0000-00000000000a' $$,
  $$ values (2) $$,
  '期間は7日より短くしない（1日を渡すと7日。20日前の T4 は入らない）'
);

select is_empty(
  $$ select 1 from public.admin_ai_popularity(365) where user_id = 'a9000000-0000-0000-0000-00000000000e' $$,
  '審査用のアカウントは、いいねされても結果に出ない'
);

select results_eq(
  $$ select ai_talkers, received_decided, received_liked, matches, matches_continued
     from public.admin_ai_popularity(90)
     where user_id = 'a9000000-0000-0000-0000-000000000001' $$,
  $$ values (0, 1, 1, 1, 0) $$,
  'T1：AI と話した人はいない。O からのいいね1、本マッチング1（O からは1通なので、続いたに数えない）'
);

select is_empty(
  $$ select 1 from public.admin_ai_popularity(90) where user_id = 'a9000000-0000-0000-0000-000000000005' $$,
  'どちらの軸にも数がない人（返事待ちの提案だけの T5）は返さない'
);

-- -----------------------------------------------------------------------------
-- 本人の前向きな数
-- -----------------------------------------------------------------------------
create function pg_temp.talkers_as(p_user uuid, p_days integer) returns integer language plpgsql as $$
declare v integer;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  v := public.my_ai_chat_talker_count(p_days);
  execute 'reset role';
  return v;
end;
$$;

select is(
  pg_temp.talkers_as('a9000000-0000-0000-0000-00000000000a', 7), 3,
  'O の7日：T1・T2・R（読める会話をそのまま数える）。見せない質問だけ・返事の途中・20日前は数えない'
);
select is(pg_temp.talkers_as('a9000000-0000-0000-0000-00000000000a', 30), 4, 'O の30日：20日前の T4 も数える');
select is(pg_temp.talkers_as('a9000000-0000-0000-0000-00000000000a', 365), 4, '日数は30日までにする（200日前の T6 は入らない）');
select is(pg_temp.talkers_as('a9000000-0000-0000-0000-000000000001', 7), 0, 'T1（話した人）の AI と話した人はいない');

insert into public.blocks (blocker_id, blocked_id)
values ('a9000000-0000-0000-0000-000000000002', 'a9000000-0000-0000-0000-00000000000a');
select is(
  pg_temp.talkers_as('a9000000-0000-0000-0000-00000000000a', 7), 2,
  'ブロックの関係になった相手（T2 が O をブロック）は数えない'
);

-- -----------------------------------------------------------------------------
-- 呼べる人
-- -----------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"a9000000-0000-0000-0000-00000000000a","role":"authenticated"}', true);
select throws_ok(
  $$ select * from public.admin_ai_popularity(90) $$,
  '42501', null,
  'ログインした利用者は、運営の2つの軸を呼べない（自分の分も見られない）'
);
reset role;

set local role anon;
select throws_ok(
  $$ select public.my_ai_chat_talker_count(7) $$,
  '42501', null,
  'ログインしていない人は、前向きな数を呼べない'
);
reset role;

select ok(
  has_function_privilege('service_role', 'public.admin_ai_popularity(integer, timestamptz)', 'execute'),
  '運営の画面のサーバー（service_role）は呼べる'
);

select * from finish();
rollback;
