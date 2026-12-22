-- やり取りの受け取り（Realtime の Broadcast・非公開チャンネル。設計判断 179）：
-- 新しいメッセージはお相手のチャンネルにだけ、運営の非表示と取り消しは2人のチャンネルに、メッセージの id だけを送る。
-- 受け取れるのは自分の id で終わるチャンネルだけ。利用者は送れない。Postgres Changes では配らない
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

-- 前提：Realtime が今日の置き場所（realtime.messages の日ごとの区分）を作っている（手元と CI では、Realtime の
-- コンテナが起動のときに作る）。失敗したら、supabase start のあとに Realtime のコンテナが動いているかを確かめる
select lives_ok(
  $$insert into realtime.messages (topic, extension, payload, event, private)
    values ('sakini-test:probe', 'broadcast', '{}'::jsonb, 'probe', true)$$,
  '前提：Realtime が今日の置き場所を作っている'
);

-- 利用者：A（女性。送る側）、B（男性）、C（関係のない人）、O（運営者）
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                        raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000', id::uuid, 'authenticated', 'authenticated', email, '', now(),
       '{"provider":"email","providers":["email"]}', '{}', now(), now()
from (values
  ('9d000001-0000-0000-0000-000000000001', 'broadcast-a@example.com'),
  ('9d000002-0000-0000-0000-000000000002', 'broadcast-b@example.com'),
  ('9d000003-0000-0000-0000-000000000003', 'broadcast-c@example.com'),
  ('9d000009-0000-0000-0000-000000000009', 'broadcast-operator@example.com')
) as u(id, email);

update public.profiles p
set display_name = v.name, gender = v.gender::public.gender, status = 'active'
from (values
  ('9d000001-0000-0000-0000-000000000001', 'あおい', 'female'),
  ('9d000002-0000-0000-0000-000000000002', 'かなた', 'male'),
  ('9d000003-0000-0000-0000-000000000003', 'しずく', 'female')
) as v(id, name, gender)
where p.user_id = v.id::uuid;

-- 本マッチング：A と B
insert into public.agent_sessions (id, user_a, user_b, engine_name, engine_version, status)
values ('9d5e0001-0000-0000-0000-000000000000', '9d000001-0000-0000-0000-000000000001',
        '9d000002-0000-0000-0000-000000000002', 'mock', 'test', 'done');
insert into public.matches (id, user_a, user_b, session_id)
values ('9d3a0001-0000-0000-0000-000000000000', '9d000001-0000-0000-0000-000000000001',
        '9d000002-0000-0000-0000-000000000002', '9d5e0001-0000-0000-0000-000000000000');

-- A が送ったメッセージの id（書いた後に読む）
create function pg_temp.from_a()
returns uuid
language sql
as $$
  select m.id from public.messages m
  where m.match_id = '9d3a0001-0000-0000-0000-000000000000'
    and m.sender_id = '9d000001-0000-0000-0000-000000000001'
$$;

-- この本マッチングのチャンネルに送られた知らせ（送った順）
create function pg_temp.sent()
returns table (topic text, event text, payload jsonb, private boolean, extension text)
language sql
as $$
  select m.topic, m.event, m.payload, m.private, m.extension
  from realtime.messages m
  where m.topic like 'chat:9d3a0001-0000-0000-0000-000000000000:%'
  order by m.inserted_at, m.topic
$$;

-- -----------------------------------------------------------------------------
-- 新しいメッセージは、お相手のチャンネルにだけ、id だけを送る（画面と同じく、送った本人として RLS 付きで書く）
-- -----------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"9d000001-0000-0000-0000-000000000001","role":"authenticated"}', true);
select lives_ok(
  $$insert into public.messages (match_id, sender_id, body)
    values ('9d3a0001-0000-0000-0000-000000000000', '9d000001-0000-0000-0000-000000000001',
            'はじめまして')$$,
  '利用者が送ると、知らせのトリガーも通る'
);
reset role;

select results_eq(
  $$select * from pg_temp.sent()$$,
  $$values ('chat:9d3a0001-0000-0000-0000-000000000000:9d000002-0000-0000-0000-000000000002',
            'message_created', jsonb_build_object('id', pg_temp.from_a()), true, 'broadcast')$$,
  '新しいメッセージは、お相手（B）の非公開チャンネルにだけ、メッセージの id だけを送る（本文は送らない）'
);

-- お相手からの返事は、A のチャンネルへ
insert into public.messages (id, match_id, sender_id, body)
values ('9de00002-0000-0000-0000-000000000002', '9d3a0001-0000-0000-0000-000000000000',
        '9d000002-0000-0000-0000-000000000002', 'よろしくお願いします');
select results_eq(
  $$select topic, event, payload from pg_temp.sent() offset 1$$,
  $$values ('chat:9d3a0001-0000-0000-0000-000000000000:9d000001-0000-0000-0000-000000000001',
            'message_created', '{"id": "9de00002-0000-0000-0000-000000000002"}'::jsonb)$$,
  'B の返事は、A のチャンネルにだけ送る'
);

-- -----------------------------------------------------------------------------
-- 運営の非表示と取り消しは、2人のチャンネルに送る。画面に出す列が変わらなければ送らない
-- -----------------------------------------------------------------------------
select public.moderation_hide_message(pg_temp.from_a(),
                                      '9d000009-0000-0000-0000-000000000009', 'テスト');
select results_eq(
  $$select topic, event, payload from pg_temp.sent() offset 2$$,
  $$values ('chat:9d3a0001-0000-0000-0000-000000000000:9d000001-0000-0000-0000-000000000001',
            'message_updated', jsonb_build_object('id', pg_temp.from_a())),
           ('chat:9d3a0001-0000-0000-0000-000000000000:9d000002-0000-0000-0000-000000000002',
            'message_updated', jsonb_build_object('id', pg_temp.from_a()))$$,
  '運営が非表示にしたら、2人のチャンネルに id だけを送る（元の本文は送らない）'
);

select public.moderation_restore_message(pg_temp.from_a(),
                                         '9d000009-0000-0000-0000-000000000009', 'テスト');
select is(
  (select count(*)::int from pg_temp.sent() where event = 'message_updated'),
  4,
  '非表示を取り消したときも、2人のチャンネルに送る'
);

update public.messages set body = body, hidden_at = hidden_at
where id = pg_temp.from_a();
select is(
  (select count(*)::int from pg_temp.sent()),
  6,
  '画面に出す列（本文・非表示・注意）が変わらない書き換えでは送らない'
);

select is(
  (select count(*)::int from pg_temp.sent() where payload <> jsonb_build_object('id', payload ->> 'id')),
  0,
  'どの知らせも、メッセージの id のほかは何も含まない'
);

-- -----------------------------------------------------------------------------
-- 受け取り：Realtime が購読のときに確かめるのと同じく、購読するチャンネルを realtime.topic に入れて読む
-- -----------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"9d000002-0000-0000-0000-000000000002","role":"authenticated"}', true);
select set_config('realtime.topic', 'chat:9d3a0001-0000-0000-0000-000000000000:9d000002-0000-0000-0000-000000000002', true);
select is(
  (select count(*)::int from realtime.messages
   where topic = 'chat:9d3a0001-0000-0000-0000-000000000000:9d000002-0000-0000-0000-000000000002'),
  3,
  'B は自分のチャンネルの知らせを受け取れる'
);
select is(
  (select count(*)::int from realtime.messages
   where topic = 'chat:9d3a0001-0000-0000-0000-000000000000:9d000001-0000-0000-0000-000000000001'),
  0,
  '自分のチャンネルを購読していても、ほかのチャンネル（お相手の A の分）の知らせは読めない'
);

select set_config('realtime.topic', 'chat:9d3a0001-0000-0000-0000-000000000000:9d000001-0000-0000-0000-000000000001', true);
select is(
  (select count(*)::int from realtime.messages
   where topic = 'chat:9d3a0001-0000-0000-0000-000000000000:9d000001-0000-0000-0000-000000000001'),
  0,
  '本マッチングのお相手でも、相手のチャンネル（A の分）は購読できない'
);

select set_config('request.jwt.claims', '{"sub":"9d000003-0000-0000-0000-000000000003","role":"authenticated"}', true);
select set_config('realtime.topic', 'chat:9d3a0001-0000-0000-0000-000000000000:9d000002-0000-0000-0000-000000000002', true);
select is(
  (select count(*)::int from realtime.messages
   where topic = 'chat:9d3a0001-0000-0000-0000-000000000000:9d000002-0000-0000-0000-000000000002'),
  0,
  '関係のない人（C）は、B のチャンネルを購読できない'
);

-- 送る決まりはないので、自分のチャンネルにも送れない（Realtime の送信の確かめと同じ insert）
select set_config('request.jwt.claims', '{"sub":"9d000002-0000-0000-0000-000000000002","role":"authenticated"}', true);
select set_config('realtime.topic', 'chat:9d3a0001-0000-0000-0000-000000000000:9d000002-0000-0000-0000-000000000002', true);
select throws_ok(
  $$insert into realtime.messages (topic, extension, payload, event, private)
    values ('chat:9d3a0001-0000-0000-0000-000000000000:9d000002-0000-0000-0000-000000000002',
            'broadcast', '{"id": "9de00002-0000-0000-0000-000000000002"}', 'message_created', true)$$,
  '42501', null,
  '利用者は Broadcast を送れない（偽の知らせを作れない）'
);
reset role;

set local role anon;
select set_config('realtime.topic', 'chat:9d3a0001-0000-0000-0000-000000000000:9d000002-0000-0000-0000-000000000002', true);
select is(
  (select count(*)::int from realtime.messages where topic like 'chat:%'),
  0,
  'ログインしていない人は、どのチャンネルも購読できない'
);
reset role;

-- -----------------------------------------------------------------------------
-- 決まりの形と、Postgres Changes をやめたこと
-- -----------------------------------------------------------------------------
select policies_are(
  'realtime', 'messages', array['chat_receive'],
  'realtime.messages の決まりは受け取りの1つだけ（送る決まりはない）'
);
select policy_cmd_is('realtime', 'messages', 'chat_receive', 'select', '受け取りの決まりは読み取り（select）だけ');
select policy_roles_are('realtime', 'messages', 'chat_receive', array['authenticated'], 'ログインした人だけ');
select is(
  (select count(*)::int from pg_publication_tables
   where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'messages'),
  0,
  'メッセージは Postgres Changes では配らない'
);

-- 送る側が決めた id（設計判断 253）：同じ id で送り直しても二重に届かない。id のほかは決められない
set local role authenticated;
set local request.jwt.claims to '{"sub":"9d000001-0000-0000-0000-000000000001","role":"authenticated"}';
select lives_ok(
  $$insert into public.messages (id, match_id, sender_id, body)
    values ('9d6d0001-0000-0000-0000-000000000000', '9d3a0001-0000-0000-0000-000000000000',
            '9d000001-0000-0000-0000-000000000001', '送り直しの確かめ')$$,
  'id を決めて送れる'
);
select throws_ok(
  $$insert into public.messages (id, match_id, sender_id, body)
    values ('9d6d0001-0000-0000-0000-000000000000', '9d3a0001-0000-0000-0000-000000000000',
            '9d000001-0000-0000-0000-000000000001', '送り直しの確かめ')$$,
  '23505', null,
  '同じ id では二重に書けない'
);
select throws_ok(
  $$insert into public.messages (id, match_id, sender_id, body, created_at)
    values ('9d6d0002-0000-0000-0000-000000000000', '9d3a0001-0000-0000-0000-000000000000',
            '9d000001-0000-0000-0000-000000000001', '過去の日付', '2026-01-01T00:00:00Z')$$,
  '42501', null,
  '送った時刻は決められない'
);
reset role;

select * from finish();
rollback;
