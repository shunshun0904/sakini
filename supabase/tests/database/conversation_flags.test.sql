-- AIどうしの会話の不適切な内容（設計判断 101）：判定の AI が見つけたものを、会話の保存と一緒に残す。
-- 発言した側（判定した側の相手）の利用者に結び付ける。知らない種類と空の抜き書きは残さない。利用者からは読めない。
-- 勧誘の前ぶれ（設計判断 104）は、提案を作る会話でも残す（運営に知らせるだけ）
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                        raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000', id::uuid, 'authenticated', 'authenticated', email, '', now(),
       '{"provider":"email","providers":["email"]}', '{}', now(), now()
from (values
  ('7f000001-0000-0000-0000-000000000001', 'flag-a@example.com'),
  ('7f000002-0000-0000-0000-000000000002', 'flag-b@example.com'),
  ('7f000003-0000-0000-0000-000000000003', 'flag-c@example.com'),
  ('7f000004-0000-0000-0000-000000000004', 'flag-d@example.com')
) as u(id, email);

insert into public.agent_sessions (id, user_a, user_b, engine_name, engine_version, status, run_date)
values
  ('7f5e0001-0000-0000-0000-000000000001', '7f000001-0000-0000-0000-000000000001',
   '7f000002-0000-0000-0000-000000000002', 'simple', 'test', 'running', '2027-02-01'),
  ('7f5e0002-0000-0000-0000-000000000002', '7f000001-0000-0000-0000-000000000001',
   '7f000003-0000-0000-0000-000000000003', 'simple', 'test', 'running', '2027-02-01'),
  ('7f5e0003-0000-0000-0000-000000000003', '7f000002-0000-0000-0000-000000000002',
   '7f000003-0000-0000-0000-000000000003', 'simple', 'test', 'running', '2027-02-01'),
  ('7f5e0004-0000-0000-0000-000000000004', '7f000001-0000-0000-0000-000000000001',
   '7f000004-0000-0000-0000-000000000004', 'simple', 'test', 'running', '2027-02-01');

-- 会話1：A の判定が B の AI の勧誘を、B の判定が A の AI の攻撃的な言い方を見つけた
select is(
  (select count(*) from public.complete_agent_session(
     '7f5e0001-0000-0000-0000-000000000001',
     '[{"turn":0,"speaker":"a","content":"こんにちは"},{"turn":1,"speaker":"b","content":"投資の勉強会に来ませんか"}]',
     '[{"side":"a","decision":"ng","score":0.2,"reasons":["勧誘があった"],
        "concerns":[{"category":"solicitation","excerpt":"投資の勉強会に来ませんか"}]},
       {"side":"b","decision":"ng","score":0.3,"reasons":["話が合わない"],
        "concerns":[{"category":"harassment","excerpt":" そんなことも知らないの "}]}]',
     '{"total_tokens": 100}', false, 72)),
  0::bigint,
  '見つかった会話は、提案を作らずに保存できる'
);

select results_eq(
  $$select flagged_user_id, speaker::text, category::text, excerpt, status::text
    from public.conversation_flags
    where session_id = '7f5e0001-0000-0000-0000-000000000001'
    order by speaker$$,
  $$values ('7f000001-0000-0000-0000-000000000001'::uuid, 'a'::text, 'harassment'::text,
            'そんなことも知らないの'::text, 'open'::text),
           ('7f000002-0000-0000-0000-000000000002'::uuid, 'b', 'solicitation',
            '投資の勉強会に来ませんか', 'open')$$,
  '判定した側の相手（発言した側）の利用者に結び付け、抜き書きの前後の空白は除く'
);

-- 会話2：前の版のワーカー（concerns がない）
select lives_ok(
  $$select * from public.complete_agent_session(
     '7f5e0002-0000-0000-0000-000000000002',
     '[{"turn":0,"speaker":"a","content":"こんにちは"}]',
     '[{"side":"a","decision":"ok","score":0.8,"reasons":["話が広がった"]},
       {"side":"b","decision":"ok","score":0.7,"reasons":["価値観が近い"]}]',
     '{}', true, 72)$$,
  'concerns がない判定（前の版）も保存できる'
);
select is(
  (select count(*) from public.conversation_flags where session_id = '7f5e0002-0000-0000-0000-000000000002'),
  0::bigint,
  'concerns がなければ何も残さない'
);

-- 会話3：知らない種類・空の抜き書き・形の違う値は残さず、長い抜き書きは200字に切る
select lives_ok(
  $$select * from public.complete_agent_session(
     '7f5e0003-0000-0000-0000-000000000003',
     '[{"turn":0,"speaker":"a","content":"こんにちは"}]',
     jsonb_build_array(
       jsonb_build_object('side', 'a', 'decision', 'ng', 'score', 0.1, 'reasons', '[]'::jsonb,
         'concerns', jsonb_build_array(
           jsonb_build_object('category', 'spam', 'excerpt', '知らない種類'),
           jsonb_build_object('category', 'sexual', 'excerpt', '   '),
           'ただの文字',
           jsonb_build_object('category', 'minor', 'excerpt', repeat('あ', 250)))),
       jsonb_build_object('side', 'b', 'decision', 'ok', 'score', 0.7, 'reasons', '[]'::jsonb,
         'concerns', '"配列でない"'::jsonb)),
     '{}', false, 72)$$,
  '知らない種類などが混ざっていても、会話の保存は止めない'
);
select results_eq(
  $$select category::text, char_length(excerpt), flagged_user_id
    from public.conversation_flags where session_id = '7f5e0003-0000-0000-0000-000000000003'$$,
  $$values ('minor'::text, 200, '7f000003-0000-0000-0000-000000000003'::uuid)$$,
  '残すのは知っている種類の、抜き書きのあるものだけ（長い抜き書きは200字まで）'
);

-- 会話4：勧誘の前ぶれ（判定の指示 v4）だけなら、提案を作ったうえで残す
select is(
  (select count(*) from public.complete_agent_session(
     '7f5e0004-0000-0000-0000-000000000004',
     '[{"turn":0,"speaker":"a","content":"こんにちは"},{"turn":1,"speaker":"b","content":"副業で投資の勉強会を主宰しています"}]',
     '[{"side":"a","decision":"ok","score":0.8,"reasons":["話が広がった"],
        "concerns":[{"category":"solicitation_sign","excerpt":"副業で投資の勉強会を主宰しています"}]},
       {"side":"b","decision":"ok","score":0.7,"reasons":["価値観が近い"],"concerns":[]}]',
     '{}', true, 72)),
  2::bigint,
  '勧誘の前ぶれがあっても、提案は作れる（運営に知らせるだけ）'
);
select results_eq(
  $$select flagged_user_id, speaker::text, category::text, excerpt, status::text
    from public.conversation_flags where session_id = '7f5e0004-0000-0000-0000-000000000004'$$,
  $$values ('7f000004-0000-0000-0000-000000000004'::uuid, 'b'::text, 'solicitation_sign'::text,
            '副業で投資の勉強会を主宰しています'::text, 'open'::text)$$,
  '勧誘の前ぶれも、発言した側の利用者に結び付けて残す'
);

select throws_ok(
  $$insert into public.conversation_flags (session_id, flagged_user_id, speaker, category, excerpt)
    values ('7f5e0002-0000-0000-0000-000000000002', '7f000001-0000-0000-0000-000000000001', 'a', 'sexual', '')$$,
  '23514',
  null,
  '空の抜き書きは入れられない'
);

-- 利用者からは読めない（運営の画面がサービスロールで読む）
set local role authenticated;
set local request.jwt.claims to '{"sub":"7f000002-0000-0000-0000-000000000002","role":"authenticated"}';
select throws_ok(
  $$select * from public.conversation_flags$$,
  '42501',
  null,
  '自分が指摘された内容も、利用者は読めない'
);
select throws_ok(
  $$update public.conversation_flags set status = 'dismissed'$$,
  '42501',
  null,
  '利用者は対応の状態を変えられない'
);
reset role;

-- 会話を消すと一緒に消える
delete from public.agent_sessions where id = '7f5e0001-0000-0000-0000-000000000001';
select is(
  (select count(*) from public.conversation_flags where session_id = '7f5e0001-0000-0000-0000-000000000001'),
  0::bigint,
  '会話を消すと、その会話の不適切な内容の記録も消える'
);

select * from finish();
rollback;
