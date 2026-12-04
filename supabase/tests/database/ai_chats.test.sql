-- AIとの会話（設計判断 190）：提案のお相手の AI と話せる条件、1日の上限、持ち主に見せる範囲、
-- ワーカーの関数、運営への通知、退会で消えること
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

-- ローカルに残ったデータで結果が変わらないよう、このトランザクションの中だけ片付けて、設定を決める
delete from private.ai_chat_daily_usage;
delete from public.ai_chat_flags;
delete from public.ops_alerts where kind = 'ai_chat_flag';
update public.service_settings set value = 'false' where key = 'ai_chat_enabled';
update public.service_settings set value = '10' where key = 'ai_chat_turns_per_day';
update public.service_settings set value = '3' where key = 'ai_chat_people_per_day';
update public.service_settings set value = '5000000' where key = 'ai_chat_daily_token_limit';

-- 利用者：T（話す人）、O1・O2・O3（提案のお相手。AI の持ち主）、X（関係のない人）
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                        raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000', id::uuid, 'authenticated', 'authenticated', email, '', now(),
       '{"provider":"email","providers":["email"]}', '{}', now(), now()
from (values
  ('ac000000-0000-0000-0000-000000000001', 'aichat-t@example.com'),
  ('ac000000-0000-0000-0000-000000000002', 'aichat-o1@example.com'),
  ('ac000000-0000-0000-0000-000000000003', 'aichat-o2@example.com'),
  ('ac000000-0000-0000-0000-000000000004', 'aichat-o3@example.com'),
  ('ac000000-0000-0000-0000-000000000005', 'aichat-x@example.com')
) as u(id, email);

update public.profiles p
set display_name = v.name, gender = v.gender::public.gender, seeking_gender = v.seeking::public.gender,
    birth_date = '1993-01-01', prefecture = '13', status = 'active', consented_at = now(),
    terms_version = '2026-11-24', questionnaire_completed_at = now(), age_verified_at = now()
from (values
  ('ac000000-0000-0000-0000-000000000001', 'たける', 'male', 'female'),
  ('ac000000-0000-0000-0000-000000000002', 'あかり', 'female', 'male'),
  ('ac000000-0000-0000-0000-000000000003', 'いろは', 'female', 'male'),
  ('ac000000-0000-0000-0000-000000000004', 'うた', 'female', 'male'),
  ('ac000000-0000-0000-0000-000000000005', 'えま', 'female', 'male')
) as v(id, name, gender, seeking)
where p.user_id = v.id::uuid;

select public.create_persona_version(u.id::uuid, u.text, '{}', '{"tone":"polite"}', 'template', '0.1.0')
from (values ('ac000000-0000-0000-0000-000000000001', 'たけるさんの人物像'),
             ('ac000000-0000-0000-0000-000000000002', 'あかりさんの人物像'),
             ('ac000000-0000-0000-0000-000000000003', 'いろはさんの人物像'),
             ('ac000000-0000-0000-0000-000000000004', 'うたさんの人物像')) as u(id, text);

-- AIどうしの会話：S1（a＝T、b＝O1）・S2（a＝T、b＝O2）・S3（a＝O3、b＝T）
insert into public.agent_sessions (id, user_a, user_b, engine_name, engine_version, status, run_date)
values ('ac5e0000-0000-0000-0000-000000000001', 'ac000000-0000-0000-0000-000000000001',
        'ac000000-0000-0000-0000-000000000002', 'mock', '0.1.0', 'done', current_date),
       ('ac5e0000-0000-0000-0000-000000000002', 'ac000000-0000-0000-0000-000000000001',
        'ac000000-0000-0000-0000-000000000003', 'mock', '0.1.0', 'done', current_date),
       ('ac5e0000-0000-0000-0000-000000000003', 'ac000000-0000-0000-0000-000000000004',
        'ac000000-0000-0000-0000-000000000001', 'mock', '0.1.0', 'done', current_date);
insert into public.agent_messages (session_id, turn, speaker, content)
values ('ac5e0000-0000-0000-0000-000000000001', 0, 'a', 'はじめまして。たけるのAIです。'),
       ('ac5e0000-0000-0000-0000-000000000001', 1, 'b', 'はじめまして。あかりのAIです。');

-- 提案：P1（T 宛て。お相手 O1）・Q1（O1 宛て。お相手 T）・P2（T 宛て。O2）・Q2（O2 宛て。T）・P3（T 宛て。O3）
insert into public.proposals (id, session_id, user_id, counterpart_id, status, expires_at)
values ('ac9a0000-0000-0000-0000-000000000001', 'ac5e0000-0000-0000-0000-000000000001',
        'ac000000-0000-0000-0000-000000000001', 'ac000000-0000-0000-0000-000000000002',
        'pending', now() + interval '72 hours'),
       ('ac9a0000-0000-0000-0000-000000000011', 'ac5e0000-0000-0000-0000-000000000001',
        'ac000000-0000-0000-0000-000000000002', 'ac000000-0000-0000-0000-000000000001',
        'pending', now() + interval '72 hours'),
       ('ac9a0000-0000-0000-0000-000000000002', 'ac5e0000-0000-0000-0000-000000000002',
        'ac000000-0000-0000-0000-000000000001', 'ac000000-0000-0000-0000-000000000003',
        'pending', now() + interval '72 hours'),
       ('ac9a0000-0000-0000-0000-000000000012', 'ac5e0000-0000-0000-0000-000000000002',
        'ac000000-0000-0000-0000-000000000003', 'ac000000-0000-0000-0000-000000000001',
        'pending', now() + interval '72 hours'),
       ('ac9a0000-0000-0000-0000-000000000003', 'ac5e0000-0000-0000-0000-000000000003',
        'ac000000-0000-0000-0000-000000000001', 'ac000000-0000-0000-0000-000000000004',
        'pending', now() + interval '72 hours');

-- -----------------------------------------------------------------------------
-- 全体のスイッチと、入力
-- -----------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims to '{"sub":"ac000000-0000-0000-0000-000000000001","role":"authenticated"}';

select throws_ok(
  $$select * from public.begin_ai_chat_turn('ac9a0000-0000-0000-0000-000000000001', 'こんにちは')$$,
  '0A000', null, '全体のスイッチが止まっている間は、話せない'
);
select results_eq(
  $$select enabled, available from public.ai_chat_status('ac9a0000-0000-0000-0000-000000000001')$$,
  $$values (false, false)$$,
  '全体のスイッチが止まっている間は、使えない・話せないと返す'
);

reset role;
update public.service_settings set value = 'true' where key = 'ai_chat_enabled';
set local role authenticated;
set local request.jwt.claims to '{"sub":"ac000000-0000-0000-0000-000000000001","role":"authenticated"}';

select throws_ok(
  $$select * from public.begin_ai_chat_turn('ac9a0000-0000-0000-0000-000000000001', '   ')$$,
  '22023', null, '空の質問は受け付けない'
);
select throws_ok(
  $$select * from public.begin_ai_chat_turn('ac9a0000-0000-0000-0000-000000000001', repeat('あ', 301))$$,
  '22023', null, '300字を超える質問は受け付けない'
);
select throws_ok(
  $$select * from public.begin_ai_chat_turn('ac9a0000-0000-0000-0000-000000000011', 'こんにちは')$$,
  'P0002', null, 'ほかの人宛ての提案では話せない'
);
select results_eq(
  $$select enabled, available, chat_id is null, enjoyed, turns_today, turns_per_day, people_today, people_per_day
    from public.ai_chat_status('ac9a0000-0000-0000-0000-000000000001')$$,
  $$values (true, true, true, false, 0, 10, 0, 3)$$,
  '話す前：使えて、話せて、今日の回数と人数は0'
);

-- -----------------------------------------------------------------------------
-- 1往復目
-- -----------------------------------------------------------------------------
select results_eq(
  $$select turns_today, turns_per_day, people_today, people_per_day
    from public.begin_ai_chat_turn('ac9a0000-0000-0000-0000-000000000001', '  休日は何をしていますか？  ')$$,
  $$values (1, 10, 1, 3)$$,
  '質問を残すと、今日の回数と人数を返す'
);
select throws_ok(
  $$select * from public.begin_ai_chat_turn('ac9a0000-0000-0000-0000-000000000001', '次の質問')$$,
  '55P03', null, '返事を作っている間は、次の質問を受け付けない'
);
select results_eq(
  $$select question, answer from public.ai_chat_turns$$,
  $$values ('休日は何をしていますか？'::text, null::text)$$,
  '話す人は、返事を待っている自分の質問を読める（前後の空白は除く）'
);

-- ワーカーの関数は、利用者のトークンでは呼べない
select throws_ok(
  $$select public.ai_chat_context(1)$$, '42501', null, '利用者は、返事を作るのに使うものを読めない'
);
select throws_ok(
  $$select public.answer_ai_chat_turn(1, '返事', '{}', '[]')$$, '42501', null, '利用者は、返事を残せない'
);
select throws_ok(
  $$select public.discard_ai_chat_turn(1, '{}')$$, '42501', null, '利用者は、質問を消すワーカーの関数を呼べない'
);
select throws_ok(
  $$select token_usage from public.ai_chat_turns$$, '42501', null, '利用者は、使ったトークンを読めない'
);
select throws_ok(
  $$select engine_name, engine_version from public.ai_chat_turns$$, '42501', null,
  '利用者は、返事を作った部品の名前と版を読めない'
);
select throws_ok(
  $$select enjoyed_at from public.ai_chats$$, '42501', null, '利用者は、「楽しかった」の時刻を直接読めない'
);

reset role;
create temp table turn1 on commit drop as
  select t.id from public.ai_chat_turns t
  join public.ai_chats c on c.id = t.chat_id
  where c.proposal_id = 'ac9a0000-0000-0000-0000-000000000001';

select results_eq(
  $$select c ->> 'question', (c ->> 'answered')::boolean, (c ->> 'available')::boolean, c ->> 'owner_name',
           c ->> 'talker_name', c ->> 'owner_side', c ->> 'owner_prefecture', c -> 'persona' ->> 'persona_text',
           jsonb_array_length(c -> 'ai_messages'), jsonb_array_length(c -> 'history')
    from (select public.ai_chat_context((select id from turn1)) as c) x$$,
  $$values ('休日は何をしていますか？'::text, false, true, 'あかり'::text, 'たける'::text, 'b'::text, '13'::text,
            'あかりさんの人物像'::text, 2, 0)$$,
  'ワーカーは、質問・持ち主の名前と人物像・話す人の名前・持ち主の側・AIどうしの会話を読める'
);

select ok(
  public.answer_ai_chat_turn((select id from turn1), '  週末は山歩きをしています。  ',
                             '{"total_tokens": 1200}', '[]', 'claude', ' 0.1.0+aichat-v3 '),
  '返事を残す'
);
select ok(
  not public.answer_ai_chat_turn((select id from turn1), '二度目の返事', '{"total_tokens": 100}', '[]',
                                 'mock', '0.1.0'),
  'すでに返事がある質問には、残さない（false）'
);
select results_eq(
  $$select answer, answered_at is not null, hidden_from_owner, (token_usage ->> 'total_tokens')::int,
           engine_name, engine_version
    from public.ai_chat_turns where id = (select id from turn1)$$,
  $$values ('週末は山歩きをしています。'::text, true, false, 1200, 'claude'::text, '0.1.0+aichat-v3'::text)$$,
  '返事と時刻と使ったトークン、返事を作った部品の名前と版（前後の空白は除く）が残る。二度目の返事では変わらない'
);
select throws_ok(
  $$select public.answer_ai_chat_turn(1, '   ', '{}', '[]')$$, '22023', null, '空の返事は残さない'
);

-- 2往復目は、まだ返事がない
set local role authenticated;
set local request.jwt.claims to '{"sub":"ac000000-0000-0000-0000-000000000001","role":"authenticated"}';
select results_eq(
  $$select turns_today, people_today
    from public.begin_ai_chat_turn('ac9a0000-0000-0000-0000-000000000001', '好きな食べ物は？')$$,
  $$values (2, 1)$$,
  '同じお相手との2回目は、人数を増やさない'
);
select is((select count(*)::int from public.ai_chat_turns), 2, '話す人は、返事を待っている質問も読める');

-- 持ち主は、返事が済んだものだけを読める。関係のない人は読めない
set local request.jwt.claims to '{"sub":"ac000000-0000-0000-0000-000000000002","role":"authenticated"}';
select results_eq(
  $$select question, answer from public.ai_chat_turns$$,
  $$values ('休日は何をしていますか？'::text, '週末は山歩きをしています。'::text)$$,
  '持ち主は、返事が済んだ質問と返事を読める'
);
select results_eq(
  $$select proposal_id, session_id, talker_id, owner_id from public.ai_chats$$,
  $$values ('ac9a0000-0000-0000-0000-000000000001'::uuid, 'ac5e0000-0000-0000-0000-000000000001'::uuid,
            'ac000000-0000-0000-0000-000000000001'::uuid, 'ac000000-0000-0000-0000-000000000002'::uuid)$$,
  '持ち主は、自分の AI と話された会話を、AIどうしの会話から見つけられる'
);
select throws_ok(
  $$select * from public.ai_chat_status('ac9a0000-0000-0000-0000-000000000001')$$,
  'P0002', null, '持ち主は、話す人宛ての提案の様子を見られない'
);
set local request.jwt.claims to '{"sub":"ac000000-0000-0000-0000-000000000005","role":"authenticated"}';
select is((select count(*)::int from public.ai_chats), 0, '関係のない人は、会話を読めない');
select is((select count(*)::int from public.ai_chat_turns), 0, '関係のない人は、質問と返事を読めない');

-- 出るべきでない内容が見つかった質問は、残して、持ち主には見せない（知らない種類と空の抜き書きは残さない）
reset role;
create temp table turn2 on commit drop as
  select t.id from public.ai_chat_turns t where t.question = '好きな食べ物は？';
select ok(
  public.answer_ai_chat_turn(
    (select id from turn2), 'カレーが好きです。',
    '{"total_tokens": 800}',
    '[{"category": "sexual", "excerpt": "好きな食べ物は？"},
      {"category": "unknown", "excerpt": "x"},
      {"category": "harassment", "excerpt": "   "},
      "not an object"]'
  ),
  '見つかった内容と一緒に返事を残す'
);
select results_eq(
  $$select flagged_user_id, category::text, excerpt, status::text from public.ai_chat_flags$$,
  $$values ('ac000000-0000-0000-0000-000000000001'::uuid, 'sexual'::text, '好きな食べ物は？'::text, 'open'::text)$$,
  '話す人に結び付けて残す。知らない種類・空の抜き書き・形の違うものは残さない'
);
select ok(
  (select hidden_from_owner from public.ai_chat_turns where id = (select id from turn2)),
  '運営が確かめる内容が見つかった質問には、持ち主に見せない印を付ける'
);
select results_eq(
  $$select jsonb_array_length(c -> 'history'), c -> 'history' -> 0 ->> 'answer'
    from (select public.ai_chat_context((select id from turn2)) as c) x$$,
  $$values (1, '週末は山歩きをしています。'::text)$$,
  'これまでの質問と返事（その質問より前のもの）を、ワーカーに渡す'
);

set local role authenticated;
set local request.jwt.claims to '{"sub":"ac000000-0000-0000-0000-000000000002","role":"authenticated"}';
select is((select count(*)::int from public.ai_chat_turns), 1, '持ち主には、見せない印の付いた質問は出ない');
select throws_ok($$select count(*) from public.ai_chat_flags$$, '42501', null, '利用者は、見つかった内容を読めない');
set local request.jwt.claims to '{"sub":"ac000000-0000-0000-0000-000000000001","role":"authenticated"}';
select is((select count(*)::int from public.ai_chat_turns where answer is not null), 2,
          '話す人は、自分の質問と返事をすべて読める');

-- 勧誘の前ぶれだけなら、持ち主に見せる（運営には知らせる）
select results_eq(
  $$select turns_today from public.begin_ai_chat_turn('ac9a0000-0000-0000-0000-000000000001', 'お仕事は？')$$,
  $$values (3)$$,
  '3回目の質問'
);
reset role;
select ok(
  public.answer_ai_chat_turn(
    (select id from public.ai_chat_turns where question = 'お仕事は？'), '会社員です。', '{}',
    '[{"category": "solicitation_sign", "excerpt": "お仕事は？"}]'
  ),
  '勧誘の前ぶれと一緒に返事を残す'
);
select ok(
  not (select hidden_from_owner from public.ai_chat_turns where question = 'お仕事は？'),
  '勧誘の前ぶれだけの質問は、持ち主に見せる'
);

-- -----------------------------------------------------------------------------
-- 1日の上限
-- -----------------------------------------------------------------------------
update public.service_settings set value = '3' where key = 'ai_chat_turns_per_day';
set local role authenticated;
set local request.jwt.claims to '{"sub":"ac000000-0000-0000-0000-000000000001","role":"authenticated"}';
select throws_ok(
  $$select * from public.begin_ai_chat_turn('ac9a0000-0000-0000-0000-000000000001', '4回目')$$,
  '54000', 'daily turn limit reached', '同じお相手の AI と話せる回数に達したら、受け付けない'
);
select results_eq(
  $$select turns_today, turns_per_day, people_today from public.ai_chat_status('ac9a0000-0000-0000-0000-000000000001')$$,
  $$values (3, 3, 1)$$,
  '今日の回数と上限を返す'
);

reset role;
update public.service_settings set value = '2' where key = 'ai_chat_people_per_day';
set local role authenticated;
set local request.jwt.claims to '{"sub":"ac000000-0000-0000-0000-000000000001","role":"authenticated"}';
select results_eq(
  $$select turns_today, people_today, people_per_day
    from public.begin_ai_chat_turn('ac9a0000-0000-0000-0000-000000000002', 'はじめまして')$$,
  $$values (1, 2, 2)$$,
  '2人目のお相手の AI と話す'
);
reset role;
select ok(
  public.answer_ai_chat_turn(
    (select id from public.ai_chat_turns where question = 'はじめまして'), 'はじめまして！', '{"total_tokens": 500}', '[]'
  ),
  '2人目の返事を残す'
);
select results_eq(
  $$select engine_name, engine_version from public.ai_chat_turns where question = 'はじめまして'$$,
  $$values (null::text, null::text)$$,
  '部品の名前と版を渡さない（前のワーカーの）返事は、null で残る'
);
set local role authenticated;
set local request.jwt.claims to '{"sub":"ac000000-0000-0000-0000-000000000001","role":"authenticated"}';
select throws_ok(
  $$select * from public.begin_ai_chat_turn('ac9a0000-0000-0000-0000-000000000003', 'こんにちは')$$,
  '54000', 'daily people limit reached', '今日話せる人数に達したら、新しいお相手とは話せない'
);
select results_eq(
  $$select turns_today, people_today
    from public.begin_ai_chat_turn('ac9a0000-0000-0000-0000-000000000002', 'もう一つ聞いてもいいですか')$$,
  $$values (2, 2)$$,
  '今日すでに話したお相手とは、人数の上限に達しても話せる'
);
reset role;
select ok(
  public.answer_ai_chat_turn(
    (select id from public.ai_chat_turns where question = 'もう一つ聞いてもいいですか'), 'どうぞ。', '{}', '[]'
  ),
  '返事を残す'
);

-- 全員の分を合わせたトークン（作れなかった返事の分も数える）
select results_eq(
  $$select total_tokens, replies from private.ai_chat_daily_usage
    where day = (now() at time zone 'Asia/Tokyo')::date$$,
  $$values (2600::bigint, 5)$$,
  '使ったトークン（残せなかった返事の分も）と、作れた返事の数を、日本時間の日ごとに数える'
);
update public.service_settings set value = '3' where key = 'ai_chat_people_per_day';
update public.service_settings set value = '2600' where key = 'ai_chat_daily_token_limit';
set local role authenticated;
set local request.jwt.claims to '{"sub":"ac000000-0000-0000-0000-000000000001","role":"authenticated"}';
select throws_ok(
  $$select * from public.begin_ai_chat_turn('ac9a0000-0000-0000-0000-000000000003', 'こんにちは')$$,
  '53000', null, '全員の分の今日のトークンが上限に達したら、受け付けない'
);
reset role;
update public.service_settings set value = '5000000' where key = 'ai_chat_daily_token_limit';

-- -----------------------------------------------------------------------------
-- 取り消し・作れなかった質問・止まった質問
-- -----------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims to '{"sub":"ac000000-0000-0000-0000-000000000001","role":"authenticated"}';
select results_eq(
  $$select people_today from public.begin_ai_chat_turn('ac9a0000-0000-0000-0000-000000000003', '取り消す質問')$$,
  $$values (3)$$,
  '3人目のお相手の AI に質問する'
);
-- お相手（持ち主）は、話す人の質問を取り消せない
set local request.jwt.claims to '{"sub":"ac000000-0000-0000-0000-000000000004","role":"authenticated"}';
select public.cancel_my_ai_chat_turn((select max(id) from public.ai_chat_turns));
reset role;
select is((select count(*)::int from public.ai_chat_turns where question = '取り消す質問'), 1,
          'ほかの人は、話す人の質問を取り消せない');
set local role authenticated;
set local request.jwt.claims to '{"sub":"ac000000-0000-0000-0000-000000000001","role":"authenticated"}';
select public.cancel_my_ai_chat_turn((select max(id) from public.ai_chat_turns));
reset role;
select is((select count(*)::int from public.ai_chat_turns where question = '取り消す質問'), 0,
          '話す人は、返事のない自分の質問を取り消せる');
select is((select count(*)::int from public.ai_chats where proposal_id = 'ac9a0000-0000-0000-0000-000000000003'), 0,
          '質問がなくなった会話は消す');

set local role authenticated;
set local request.jwt.claims to '{"sub":"ac000000-0000-0000-0000-000000000001","role":"authenticated"}';
select results_eq(
  $$select turns_today from public.begin_ai_chat_turn('ac9a0000-0000-0000-0000-000000000003', '作れない質問')$$,
  $$values (1)$$,
  '取り消した分は、今日の回数に数えない'
);
reset role;
select public.discard_ai_chat_turn((select id from public.ai_chat_turns where question = '作れない質問'),
                                   '{"total_tokens": 300}');
select is((select count(*)::int from public.ai_chat_turns where question = '作れない質問'), 0,
          'ワーカーは、返事を作れなかった質問を消す');
select is((select count(*)::int from public.ai_chats where proposal_id = 'ac9a0000-0000-0000-0000-000000000003'), 0,
          '質問がなくなった会話は消す（ワーカー）');
select is((select total_tokens from private.ai_chat_daily_usage
           where day = (now() at time zone 'Asia/Tokyo')::date), 2900::bigint,
          '作れなかった返事で使ったトークンも数える');

set local role authenticated;
set local request.jwt.claims to '{"sub":"ac000000-0000-0000-0000-000000000001","role":"authenticated"}';
select lives_ok(
  $$select * from public.begin_ai_chat_turn('ac9a0000-0000-0000-0000-000000000003', '止まった質問')$$,
  '質問する'
);
reset role;
update public.ai_chat_turns set created_at = now() - interval '4 minutes' where question = '止まった質問';
set local role authenticated;
set local request.jwt.claims to '{"sub":"ac000000-0000-0000-0000-000000000001","role":"authenticated"}';
select lives_ok(
  $$select * from public.begin_ai_chat_turn('ac9a0000-0000-0000-0000-000000000003', '新しい質問')$$,
  '3分より前から返事のない質問があっても、次の質問を受け付ける'
);
select results_eq(
  $$select question from public.ai_chat_turns t
    join public.ai_chats c on c.id = t.chat_id
    where c.proposal_id = 'ac9a0000-0000-0000-0000-000000000003'$$,
  $$values ('新しい質問'::text)$$,
  '止まった質問は消す'
);

-- -----------------------------------------------------------------------------
-- 「楽しかった」
-- -----------------------------------------------------------------------------
select throws_ok(
  $$select public.set_ai_chat_enjoyed('ac9a0000-0000-0000-0000-000000000003', true)$$,
  'P0002', null, '返事がまだない会話には、「楽しかった」を付けられない'
);
select lives_ok(
  $$select public.set_ai_chat_enjoyed('ac9a0000-0000-0000-0000-000000000001', true)$$,
  '「楽しかった」を付ける'
);
select is((select enjoyed from public.ai_chat_status('ac9a0000-0000-0000-0000-000000000001')), true,
          '話す人には、「楽しかった」を付けたかを返す');
select lives_ok(
  $$select public.set_ai_chat_enjoyed('ac9a0000-0000-0000-0000-000000000001', false)$$,
  '「楽しかった」を外す'
);
select is((select enjoyed from public.ai_chat_status('ac9a0000-0000-0000-0000-000000000001')), false,
          '外したら false を返す');
set local request.jwt.claims to '{"sub":"ac000000-0000-0000-0000-000000000002","role":"authenticated"}';
select throws_ok(
  $$select public.set_ai_chat_enjoyed('ac9a0000-0000-0000-0000-000000000001', true)$$,
  'P0002', null, '持ち主は、「楽しかった」を付けられない'
);

-- -----------------------------------------------------------------------------
-- 話せる条件（P2：お相手 O2）。理由は分けて返さない
-- -----------------------------------------------------------------------------
-- 持ち主は、自分の設定で止められる
set local request.jwt.claims to '{"sub":"ac000000-0000-0000-0000-000000000003","role":"authenticated"}';
select lives_ok(
  $$update public.profiles set ai_chat_open = false where user_id = 'ac000000-0000-0000-0000-000000000003'$$,
  '持ち主は、自分の AI と話せるかを設定で切り替えられる'
);
set local request.jwt.claims to '{"sub":"ac000000-0000-0000-0000-000000000001","role":"authenticated"}';
select is((select available from public.ai_chat_status('ac9a0000-0000-0000-0000-000000000002')), false,
          '持ち主が止めていたら、話せない');
select throws_ok(
  $$select * from public.begin_ai_chat_turn('ac9a0000-0000-0000-0000-000000000002', 'こんにちは')$$,
  '55000', null, '持ち主が止めていたら、質問を受け付けない'
);
reset role;
update public.profiles set ai_chat_open = true where user_id = 'ac000000-0000-0000-0000-000000000003';

create temp table cases (label text, setup text, cleanup text) on commit drop;
insert into cases values
  ('持ち主が話す人をブロックしている',
   $$insert into public.blocks (blocker_id, blocked_id) values ('ac000000-0000-0000-0000-000000000003', 'ac000000-0000-0000-0000-000000000001')$$,
   $$delete from public.blocks where blocker_id = 'ac000000-0000-0000-0000-000000000003'$$),
  ('話す人が持ち主をブロックしている',
   $$insert into public.blocks (blocker_id, blocked_id) values ('ac000000-0000-0000-0000-000000000001', 'ac000000-0000-0000-0000-000000000003')$$,
   $$delete from public.blocks where blocker_id = 'ac000000-0000-0000-0000-000000000001'$$),
  ('持ち主がお休み中',
   $$update public.profiles set status = 'paused' where user_id = 'ac000000-0000-0000-0000-000000000003'$$,
   $$update public.profiles set status = 'active' where user_id = 'ac000000-0000-0000-0000-000000000003'$$),
  ('持ち主が利用停止',
   $$update public.profiles set status = 'banned' where user_id = 'ac000000-0000-0000-0000-000000000003'$$,
   $$update public.profiles set status = 'active' where user_id = 'ac000000-0000-0000-0000-000000000003'$$),
  ('持ち主が本人確認のやり直し中',
   $$update public.profiles set reverification_requested_at = now() where user_id = 'ac000000-0000-0000-0000-000000000003'$$,
   $$update public.profiles set reverification_requested_at = null where user_id = 'ac000000-0000-0000-0000-000000000003'$$),
  ('持ち主の AI がない',
   $$update public.agent_personas set is_active = false where user_id = 'ac000000-0000-0000-0000-000000000003'$$,
   $$update public.agent_personas set is_active = true where user_id = 'ac000000-0000-0000-0000-000000000003' and version = 1$$),
  ('話す人の年齢確認が済んでいない',
   $$update public.profiles set age_verified_at = null where user_id = 'ac000000-0000-0000-0000-000000000001'$$,
   $$update public.profiles set age_verified_at = now() where user_id = 'ac000000-0000-0000-0000-000000000001'$$),
  ('話す人が本人確認のやり直し中',
   $$update public.profiles set reverification_requested_at = now() where user_id = 'ac000000-0000-0000-0000-000000000001'$$,
   $$update public.profiles set reverification_requested_at = null where user_id = 'ac000000-0000-0000-0000-000000000001'$$),
  ('提案の期限が過ぎた',
   $$update public.proposals set expires_at = now() - interval '1 minute' where id = 'ac9a0000-0000-0000-0000-000000000002'$$,
   $$update public.proposals set expires_at = now() + interval '72 hours' where id = 'ac9a0000-0000-0000-0000-000000000002'$$),
  ('話す人が返事をした',
   $$update public.proposals set status = 'declined' where id = 'ac9a0000-0000-0000-0000-000000000002'$$,
   $$update public.proposals set status = 'pending' where id = 'ac9a0000-0000-0000-0000-000000000002'$$);

create or replace function pg_temp.available_when(p_setup text, p_cleanup text)
returns boolean
language plpgsql
as $$
declare
  v_available boolean;
begin
  execute p_setup;
  set local role authenticated;
  perform set_config('request.jwt.claims',
                     '{"sub":"ac000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
  select s.available into v_available from public.ai_chat_status('ac9a0000-0000-0000-0000-000000000002') s;
  reset role;
  execute p_cleanup;
  return v_available;
end;
$$;

select is(pg_temp.available_when(setup, cleanup), false, label || 'ときは、話せない')
from cases order by label;

select is(pg_temp.available_when('select 1', 'select 1'), true, '条件をもとに戻すと、話せる');

-- お相手が見送っていても話せる（見送りは伝えない）
update public.proposals set status = 'declined' where id = 'ac9a0000-0000-0000-0000-000000000012';
select is(pg_temp.available_when('select 1', 'select 1'), true,
          'お相手が見送っていても、話す人の提案が返事待ちなら話せる');

-- 質問を残したあとにブロックされたら、ワーカーは返事を作らない
insert into public.blocks (blocker_id, blocked_id)
values ('ac000000-0000-0000-0000-000000000002', 'ac000000-0000-0000-0000-000000000001');
select is((public.ai_chat_context((select id from turn2)) ->> 'available')::boolean, false,
          'ブロックされたあとは、ワーカーに「話せない」と伝える');
delete from public.blocks where blocker_id = 'ac000000-0000-0000-0000-000000000002';

-- 持ち主の側：S3 は持ち主（O3）が a
select is(
  public.ai_chat_context((select id from public.ai_chat_turns where question = '新しい質問')) ->> 'owner_side',
  'a', '持ち主が AIどうしの会話の a なら a を返す'
);

-- ログインしていない人は呼べない
set local role anon;
select throws_ok(
  $$select * from public.begin_ai_chat_turn('ac9a0000-0000-0000-0000-000000000001', 'こんにちは')$$,
  '42501', null, 'ログインしていない人は、質問を残せない'
);
select throws_ok(
  $$select * from public.ai_chat_status('ac9a0000-0000-0000-0000-000000000001')$$,
  '42501', null, 'ログインしていない人は、様子を見られない'
);
reset role;

-- -----------------------------------------------------------------------------
-- 運営への通知・回数制限
-- -----------------------------------------------------------------------------
select results_eq(
  $$select item_count, threshold from public.claim_ops_alerts() where kind = 'ai_chat_flag'$$,
  $$values (2, 1)$$,
  '運営がまだ確かめていない、質問に見つかった内容があれば、運営に知らせる'
);
select is(
  (select count(*)::int from public.claim_ops_alerts() where kind = 'ai_chat_flag'), 0,
  '同じ通知は、1日たつまで送り直さない'
);
select is(
  (select max_count from private.rate_limit_rules where name = 'aiChat'), 60,
  '質問を送る回数制限（aiChat）がある'
);

-- -----------------------------------------------------------------------------
-- 退会：話した会話と、話された会話を消す。見つかった内容の抜き書きは残す
-- -----------------------------------------------------------------------------
update public.profiles set status = 'deleted' where user_id = 'ac000000-0000-0000-0000-000000000003';
select is((select count(*)::int from public.ai_chats where owner_id = 'ac000000-0000-0000-0000-000000000003'), 0,
          '持ち主が退会したら、その AI と話された会話を消す');
select is((select count(*)::int from public.ai_chats where talker_id = 'ac000000-0000-0000-0000-000000000001'), 2,
          'ほかのお相手との会話は残す');

update public.profiles set status = 'deleted' where user_id = 'ac000000-0000-0000-0000-000000000001';
select is((select count(*)::int from public.ai_chats where talker_id = 'ac000000-0000-0000-0000-000000000001'), 0,
          '話す人が退会したら、話した会話を消す');
select results_eq(
  $$select category::text, turn_id is null from public.ai_chat_flags order by category$$,
  $$values ('sexual'::text, true), ('solicitation_sign'::text, true)$$,
  '見つかった内容の抜き書きは、運営の確かめのため残す'
);

select * from finish();
rollback;
