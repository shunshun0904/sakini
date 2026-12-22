-- 「私らしくない」（設計判断 251）：自分の側の、見えている発言にだけ残せること、本人だけが読めて消せること、
-- 新しい5つまでなこと、残すとあなたのAIを作り直す対象になること、退会で消えること
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();
delete from public.voice_requests;

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                        raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000', id::uuid, 'authenticated', 'authenticated', email, '', now(),
       '{"provider":"email","providers":["email"]}', '{}', now(), now()
from (values
  ('a2510000-0000-0000-0000-000000000001', 'voice-a@example.com'),
  ('b2510000-0000-0000-0000-000000000002', 'voice-b@example.com'),
  ('c2510000-0000-0000-0000-000000000003', 'voice-c@example.com')
) as u(id, email);
update public.profiles
set status = 'active', questionnaire_completed_at = now()
where user_id in ('a2510000-0000-0000-0000-000000000001', 'b2510000-0000-0000-0000-000000000002',
                  'c2510000-0000-0000-0000-000000000003');
insert into public.agent_personas (user_id, version, persona_text, hard_constraints, style, generator_name,
                                   generator_version, is_active, created_at)
values ('a2510000-0000-0000-0000-000000000001', 1, 'テストの人物像', '{}', '{}', 'template', '0.1.0', true,
        now() - interval '1 day');
insert into public.agent_sessions (id, user_a, user_b, engine_name, engine_version, run_date, status)
values ('d2510000-0000-0000-0000-000000000004', 'a2510000-0000-0000-0000-000000000001',
        'b2510000-0000-0000-0000-000000000002', 'mock', '0.1.0', '2026-12-22', 'done');
insert into public.proposals (session_id, user_id, counterpart_id, status, expires_at) values
  ('d2510000-0000-0000-0000-000000000004', 'a2510000-0000-0000-0000-000000000001',
   'b2510000-0000-0000-0000-000000000002', 'pending', now() + interval '3 days'),
  ('d2510000-0000-0000-0000-000000000004', 'b2510000-0000-0000-0000-000000000002',
   'a2510000-0000-0000-0000-000000000001', 'pending', now() + interval '3 days');
-- 奇数が A の AI、偶数が B の AI。15 はまだ見えない
insert into public.agent_messages (session_id, turn, speaker, content, visible_at)
select 'd2510000-0000-0000-0000-000000000004', n, (case when n % 2 = 1 then 'a' else 'b' end)::public.session_side,
       'テストの発言', case when n = 15 then now() + interval '1 hour' else now() - interval '1 hour' end
from generate_series(1, 15) n;
update public.profiles set answers_updated_at = null
where user_id = 'a2510000-0000-0000-0000-000000000001';

select is((select max_count || '/' || window_seconds from private.rate_limit_rules where name = 'voiceRequest'),
          '20/86400', '回数制限は1日に20回まで');
set local role anon;
select throws_ok($$ select public.add_voice_request('d2510000-0000-0000-0000-000000000004', 1, 'もっとくだけて') $$,
                 '42501', null, 'ログインしていない人は残せない');
select throws_ok($$ select * from public.voice_requests $$, '42501', null, 'ログインしていない人は読めない');
reset role;

set local role authenticated;
set local request.jwt.claims to '{"sub":"a2510000-0000-0000-0000-000000000001","role":"authenticated"}';
select isnt(public.add_voice_request('d2510000-0000-0000-0000-000000000004', 1, E'  もっと\n くだけて '), null,
            'A は自分のAIの発言に残せる');
select results_eq($$ select turn, request from public.voice_requests $$, $$ values (1, 'もっと くだけて'::text) $$,
                  '改行と続いた空白は1つの空白にする');
select throws_ok($$ select public.add_voice_request('d2510000-0000-0000-0000-000000000004', 2, 'x') $$, 'P0002', null,
                 'お相手のAIの発言には残せない');
select throws_ok($$ select public.add_voice_request('d2510000-0000-0000-0000-000000000004', 15, 'x') $$, 'P0002', null,
                 'まだ見えていない発言には残せない（あることも分からない）');
select throws_ok($$ select public.add_voice_request('d2510000-0000-0000-0000-000000000004', 1, '  ') $$, '22023', null,
                 '空の希望は残せない');
select throws_ok($$ select public.add_voice_request('d2510000-0000-0000-0000-000000000004', 1, repeat('あ', 61)) $$,
                 '22023', null, '61字は残せない');
select throws_ok(
  $$ insert into public.voice_requests (user_id, turn, request) values ('a2510000-0000-0000-0000-000000000001', 1, 'x') $$,
  '42501', null, '表に直接は書けない（関数の確かめを通す）');
select throws_ok($$ update public.voice_requests set request = 'x' $$, '42501', null, '表を直接は直せない');

select lives_ok($$ select public.add_voice_request('d2510000-0000-0000-0000-000000000004', 1, '書き直し') $$, '同じ発言に書き直せる');
select results_eq($$ select turn, request from public.voice_requests $$, $$ values (1, '書き直し'::text) $$,
                  '同じ発言には1つだけ残る');
select lives_ok(
  $$ select public.add_voice_request('d2510000-0000-0000-0000-000000000004', n, '希望' || n) from unnest(array[3,5,7,9,11]) n $$,
  '続けて5つ残せる');
reset role;
select is((select count(*)::int from public.voice_requests where user_id = 'a2510000-0000-0000-0000-000000000001'), 5,
          '残るのは5つまで');
select ok(not exists (select 1 from public.voice_requests where turn = 1), 'いちばん古いものが消える');
select ok(exists (select 1 from public.list_stale_personas(1000)
                  where user_id = 'a2510000-0000-0000-0000-000000000001'), '残すと、夜に作り直す対象になる');

-- B・C には見えず、消せない
set local role authenticated;
set local request.jwt.claims to '{"sub":"b2510000-0000-0000-0000-000000000002","role":"authenticated"}';
select is((select count(*)::int from public.voice_requests), 0, 'お相手には見えない');
delete from public.voice_requests;
set local request.jwt.claims to '{"sub":"c2510000-0000-0000-0000-000000000003","role":"authenticated"}';
select throws_ok($$ select public.add_voice_request('d2510000-0000-0000-0000-000000000004', 1, 'x') $$, 'P0002', null,
                 '関係のない人は残せない');
set local request.jwt.claims to '{"sub":"a2510000-0000-0000-0000-000000000001","role":"authenticated"}';
select is((select count(*)::int from public.voice_requests), 5, 'お相手が消そうとしても、本人の分は残る');
delete from public.voice_requests where turn = 3;
select is((select count(*)::int from public.voice_requests), 4, '本人は消せる');
reset role;

update public.profiles set status = 'deleted' where user_id = 'a2510000-0000-0000-0000-000000000001';
select is((select count(*)::int from public.voice_requests where user_id = 'a2510000-0000-0000-0000-000000000001'), 0,
          '退会で消える');
select * from finish();
rollback;
