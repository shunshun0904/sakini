-- 本マッチングを終える（設計判断 81）：当事者だけが終えられ、終えるとお互いにメッセージを送れない。
-- これまでのメッセージは残り、通報やブロックにはならない
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                        raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000', id::uuid, 'authenticated', 'authenticated', email, '', now(),
       '{"provider":"email","providers":["email"]}', '{}', now(), now()
from (values
  ('e2d00000-0000-0000-0000-000000000001', 'end-a@example.com'),
  ('e2d00000-0000-0000-0000-000000000002', 'end-b@example.com'),
  ('e2d00000-0000-0000-0000-000000000003', 'end-c@example.com')
) as u(id, email);
update public.profiles p
set display_name = v.name, status = 'active', gender = v.gender::public.gender
from (values
  ('e2d00000-0000-0000-0000-000000000001', 'あおい', 'female'),
  ('e2d00000-0000-0000-0000-000000000002', 'ゆうと', 'female'),
  ('e2d00000-0000-0000-0000-000000000003', 'かいと', 'male')
) as v(id, name, gender)
where p.user_id = v.id::uuid;
insert into public.agent_sessions (id, user_a, user_b, engine_name, engine_version, status)
values ('e2d05e55-0000-0000-0000-000000000001', 'e2d00000-0000-0000-0000-000000000001',
        'e2d00000-0000-0000-0000-000000000002', 'mock', 'test', 'done');
insert into public.matches (id, user_a, user_b, session_id)
values ('e2d0a7c0-0000-0000-0000-000000000001', 'e2d00000-0000-0000-0000-000000000001',
        'e2d00000-0000-0000-0000-000000000002', 'e2d05e55-0000-0000-0000-000000000001');

-- 当事者でない人は終えられない
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"e2d00000-0000-0000-0000-000000000003","role":"authenticated"}', true);
select throws_ok(
  $$select public.end_match('e2d0a7c0-0000-0000-0000-000000000001')$$,
  'P0002', null, '当事者でない人は、本マッチングを終えられない'
);
reset role;

set local role anon;
select throws_ok(
  $$select public.end_match('e2d0a7c0-0000-0000-0000-000000000001')$$,
  '42501', null, 'ログインしていない人は呼べない'
);
reset role;

-- 当事者が終える
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"e2d00000-0000-0000-0000-000000000001","role":"authenticated"}', true);
select lives_ok(
  $$insert into public.messages (match_id, sender_id, body)
    values ('e2d0a7c0-0000-0000-0000-000000000001', 'e2d00000-0000-0000-0000-000000000001', 'こんにちは')$$,
  '終える前は送れる'
);
select lives_ok(
  $$select public.end_match('e2d0a7c0-0000-0000-0000-000000000001')$$,
  '当事者は本マッチングを終えられる'
);
select throws_ok(
  $$insert into public.messages (match_id, sender_id, body)
    values ('e2d0a7c0-0000-0000-0000-000000000001', 'e2d00000-0000-0000-0000-000000000001', 'まだ送れる？')$$,
  '42501', null, '終えた人は、もう送れない'
);
reset role;

-- お相手の側
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"e2d00000-0000-0000-0000-000000000002","role":"authenticated"}', true);
select is(
  (select status::text from public.get_match_detail('e2d0a7c0-0000-0000-0000-000000000001')),
  'closed',
  'お相手には、終了した本マッチングとして見える'
);
select is(
  (select count(*)::int from public.messages where match_id = 'e2d0a7c0-0000-0000-0000-000000000001'),
  1,
  'これまでのメッセージは残り、お相手も読める'
);
select is(
  (select count(*)::int from public.list_my_matches() where match_id = 'e2d0a7c0-0000-0000-0000-000000000001'),
  1,
  'お相手のメッセージの一覧にも、終了したものとして残る（ブロックとは違う）'
);
select throws_ok(
  $$insert into public.messages (match_id, sender_id, body)
    values ('e2d0a7c0-0000-0000-0000-000000000001', 'e2d00000-0000-0000-0000-000000000002', '返信します')$$,
  '42501', null, 'お相手も、もう送れない'
);
select lives_ok(
  $$select public.end_match('e2d0a7c0-0000-0000-0000-000000000001')$$,
  'すでに終わった本マッチングを終えても、何も起きない（エラーにしない）'
);
reset role;

select is(
  (select closed_at is not null from public.matches where id = 'e2d0a7c0-0000-0000-0000-000000000001'),
  true,
  '終えた時刻が残る'
);
select is(
  (select count(*)::int from public.blocks
   where 'e2d00000-0000-0000-0000-000000000001' in (blocker_id, blocked_id)),
  0,
  '終えても、ブロックにはならない'
);
select is(
  (select count(*)::int from public.reports
   where 'e2d00000-0000-0000-0000-000000000001' in (reporter_id, reported_id)),
  0,
  '終えても、通報にはならない'
);
select is(
  (select count(*)::int from public.list_excluded_pairs()
   where user_x = 'e2d00000-0000-0000-0000-000000000001' and user_y = 'e2d00000-0000-0000-0000-000000000002'),
  1,
  '一度 AIマッチングした2人は、日次バッチでペアにしない（終えたあとも同じ）'
);

select * from finish();
rollback;
