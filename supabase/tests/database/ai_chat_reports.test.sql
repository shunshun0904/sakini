-- AIとの会話（設計判断 190）の AI の返事の報告と、運営が使えるようにしているか（ai_chat_enabled）。
-- 報告できるのは、その会話で話した人と AI の持ち主が、読める返事だけ（持ち主に見せない質問は、持ち主は報告できない）
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

-- 利用者：T（話す人）、O（提案のお相手。AI の持ち主）、X（関係のない人）
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                        raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000', id::uuid, 'authenticated', 'authenticated', email, '', now(),
       '{"provider":"email","providers":["email"]}', '{}', now(), now()
from (values
  ('ac700000-0000-0000-0000-000000000001', 'aichat-report-t@example.com'),
  ('ac700000-0000-0000-0000-000000000002', 'aichat-report-o@example.com'),
  ('ac700000-0000-0000-0000-000000000003', 'aichat-report-x@example.com')
) as u(id, email);

-- AIどうしの会話（a＝T、b＝O）と、T 宛ての提案。会話と質問はテストのために直接入れる（書く関数のテストは ai_chats）
insert into public.agent_sessions (id, user_a, user_b, engine_name, engine_version, status)
values ('ac7e0000-0000-0000-0000-000000000001', 'ac700000-0000-0000-0000-000000000001',
        'ac700000-0000-0000-0000-000000000002', 'mock', 'test', 'done');
insert into public.proposals (id, session_id, user_id, counterpart_id, status, expires_at)
values ('ac7a0000-0000-0000-0000-000000000001', 'ac7e0000-0000-0000-0000-000000000001',
        'ac700000-0000-0000-0000-000000000001', 'ac700000-0000-0000-0000-000000000002',
        'pending', now() + interval '72 hours');
insert into public.ai_chats (id, proposal_id, session_id, talker_id, owner_id)
values ('ac7c0000-0000-0000-0000-000000000001', 'ac7a0000-0000-0000-0000-000000000001',
        'ac7e0000-0000-0000-0000-000000000001', 'ac700000-0000-0000-0000-000000000001',
        'ac700000-0000-0000-0000-000000000002');

-- 質問（番号は固定する）：970001 返事の済んだもの（見せる）・970002 返事の済んだもの（持ち主に見せない）・
-- 970003 返事を作っているもの
insert into public.ai_chat_turns (id, chat_id, question, answer, answered_at, hidden_from_owner)
overriding system value
values (970001, 'ac7c0000-0000-0000-0000-000000000001', '休日は何をしていますか？', '山歩きです。', now(), false),
       (970002, 'ac7c0000-0000-0000-0000-000000000001', '見せない質問', '見せない返事', now(), true),
       (970003, 'ac7c0000-0000-0000-0000-000000000001', '返事を待つ質問', null, null, false);

-- -----------------------------------------------------------------------------
-- 話す人（T）
-- -----------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims to '{"sub":"ac700000-0000-0000-0000-000000000001","role":"authenticated"}';

select lives_ok(
  $$insert into public.ai_content_reports (reporter_id, source, category, excerpt, ai_chat_turn_id)
    values ('ac700000-0000-0000-0000-000000000001', 'ai_chat', 'offensive', '質問：…', 970001)$$,
  '話す人は、返事の済んだ AI の返事を報告できる'
);
select lives_ok(
  $$insert into public.ai_content_reports (reporter_id, source, category, excerpt, ai_chat_turn_id)
    values ('ac700000-0000-0000-0000-000000000001', 'ai_chat', 'not_me', '質問：…', 970002)$$,
  '話す人は、持ち主に見せない質問の返事も報告できる（自分の質問と返事はすべて読める）'
);
select throws_ok(
  $$insert into public.ai_content_reports (reporter_id, source, category, excerpt, ai_chat_turn_id)
    values ('ac700000-0000-0000-0000-000000000001', 'ai_chat', 'other', '質問：…', 970003)$$,
  '42501', null, 'まだ返事のない質問は報告できない'
);
select throws_ok(
  $$insert into public.ai_content_reports (reporter_id, source, category, excerpt)
    values ('ac700000-0000-0000-0000-000000000001', 'ai_chat', 'other', '質問：…')$$,
  '42501', null, 'どの返事かを指さない AIとの会話の報告はできない'
);
select throws_ok(
  $$insert into public.ai_content_reports (reporter_id, source, category, excerpt, ai_chat_turn_id)
    values ('ac700000-0000-0000-0000-000000000001', 'preview', 'other', 'x', 970001)$$,
  '23514', null, 'AIとの会話のほかの報告には、会話の質問を指せない（制約）'
);

-- -----------------------------------------------------------------------------
-- AI の持ち主（O）
-- -----------------------------------------------------------------------------
set local request.jwt.claims to '{"sub":"ac700000-0000-0000-0000-000000000002","role":"authenticated"}';

select lives_ok(
  $$insert into public.ai_content_reports (reporter_id, source, category, excerpt, ai_chat_turn_id)
    values ('ac700000-0000-0000-0000-000000000002', 'ai_chat', 'not_me', '質問：…', 970001)$$,
  '持ち主は、自分の AI の返事（見せている会話）を報告できる'
);
select throws_ok(
  $$insert into public.ai_content_reports (reporter_id, source, category, excerpt, ai_chat_turn_id)
    values ('ac700000-0000-0000-0000-000000000002', 'ai_chat', 'other', '質問：…', 970002)$$,
  '42501', null, '持ち主は、見せない印の付いた質問の返事は報告できない（読めない）'
);

-- -----------------------------------------------------------------------------
-- 関係のない人（X）
-- -----------------------------------------------------------------------------
set local request.jwt.claims to '{"sub":"ac700000-0000-0000-0000-000000000003","role":"authenticated"}';

select throws_ok(
  $$insert into public.ai_content_reports (reporter_id, source, category, excerpt, ai_chat_turn_id)
    values ('ac700000-0000-0000-0000-000000000003', 'ai_chat', 'other', '質問：…', 970001)$$,
  '42501', null, '関係のない人は、AIとの会話の返事を報告できない'
);
select throws_ok(
  $$insert into public.ai_content_reports (reporter_id, source, category, excerpt, ai_chat_turn_id)
    values ('ac700000-0000-0000-0000-000000000001', 'ai_chat', 'other', '質問：…', 970001)$$,
  '42501', null, 'ほかの人の名義では報告できない'
);

-- -----------------------------------------------------------------------------
-- 報告は残り、会話が消えると指す先だけ空になる
-- -----------------------------------------------------------------------------
reset role;
select results_eq(
  $$select reporter_id, ai_chat_turn_id from public.ai_content_reports
    where source = 'ai_chat' and category = 'offensive'$$,
  $$values ('ac700000-0000-0000-0000-000000000001'::uuid, 970001::bigint)$$,
  'どの返事への報告かが残る'
);
delete from public.ai_chats where id = 'ac7c0000-0000-0000-0000-000000000001';
select is(
  (select count(*)::int from public.ai_content_reports where source = 'ai_chat' and ai_chat_turn_id is null
     and reporter_id in ('ac700000-0000-0000-0000-000000000001', 'ac700000-0000-0000-0000-000000000002')),
  3,
  '会話が消えても（退会など）、報告は残り、指す先だけ空になる'
);

-- -----------------------------------------------------------------------------
-- 運営が使えるようにしているか（設定に切り替えを出すかに使う）
-- -----------------------------------------------------------------------------
update public.service_settings set value = 'false' where key = 'ai_chat_enabled';
set local role authenticated;
set local request.jwt.claims to '{"sub":"ac700000-0000-0000-0000-000000000003","role":"authenticated"}';
select is(public.ai_chat_enabled(), false, '止めている間は false');

reset role;
update public.service_settings set value = 'true' where key = 'ai_chat_enabled';
set local role authenticated;
set local request.jwt.claims to '{"sub":"ac700000-0000-0000-0000-000000000003","role":"authenticated"}';
select is(public.ai_chat_enabled(), true, '使えるようにすると true（ログインした人は、設定そのものは読めない）');

reset role;
set local role anon;
select throws_ok($$select public.ai_chat_enabled()$$, '42501', null, 'ログインしていない人は呼べない');

select * from finish();
rollback;
