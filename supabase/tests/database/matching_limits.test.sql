-- 毎晩のAIの会話の上限（設計判断 124）：返事待ちの上限と、しばらく開いていないとみなす日数の初期値、
-- 開いたことの記録（本人だけ・1時間に1回まで・直接は書けない）、しばらく開いていない人を対象とさがすの一覧から外すこと、
-- 返事をしていないAIマッチングの数え方
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

-- ローカルに E2E などのデータが残っていても結果が変わらないよう、このトランザクションの中だけ片付ける
update public.profiles set status = 'paused' where status = 'active';
delete from public.agent_sessions;
delete from public.blocks;
delete from public.reports;
delete from public.picks;
delete from public.discover_lists;

-- 利用者：A（女性、東京、男性を希望）と男性の B（最近開いた）・C（8日前に開いたきり）・D（6日前に開いた）
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                        raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000', id::uuid, 'authenticated', 'authenticated', email, '', now(),
       '{"provider":"email","providers":["email"]}', '{}', now(), now()
from (values
  ('e1000000-0000-0000-0000-000000000001', 'limits-a@example.com'),
  ('e2000000-0000-0000-0000-000000000002', 'limits-b@example.com'),
  ('e3000000-0000-0000-0000-000000000003', 'limits-c@example.com'),
  ('e4000000-0000-0000-0000-000000000004', 'limits-d@example.com')
) as u(id, email);

update public.profiles p
set display_name = v.name, gender = v.gender::public.gender, seeking_gender = v.seeking::public.gender,
    birth_date = '1992-01-01', prefecture = '13', status = 'active', consented_at = now(),
    terms_version = '2026-11-24', questionnaire_completed_at = now(), age_verified_at = now(),
    last_active_at = now() - v.since::interval
from (values
  ('e1000000-0000-0000-0000-000000000001', 'あさ', 'female', 'male', '0 days'),
  ('e2000000-0000-0000-0000-000000000002', 'いる', 'male', 'female', '2 hours'),
  ('e3000000-0000-0000-0000-000000000003', 'うの', 'male', 'female', '8 days'),
  ('e4000000-0000-0000-0000-000000000004', 'えい', 'male', 'female', '6 days')
) as v(id, name, gender, seeking, since)
where p.user_id = v.id::uuid;

select public.create_persona_version(u.id::uuid, '人物像', '{}', '{}', 'template', '0.1.0')
from (values ('e1000000-0000-0000-0000-000000000001'), ('e2000000-0000-0000-0000-000000000002'),
             ('e3000000-0000-0000-0000-000000000003'), ('e4000000-0000-0000-0000-000000000004')) as u(id);

-- -----------------------------------------------------------------------------
-- 初期値
-- -----------------------------------------------------------------------------
select is(
  (select max_pending_proposals from public.plan_limits where plan = 'free'), 5,
  '返事をしていないAIマッチングが5人に達したら、毎晩の会話を作らない'
);
select is(
  (select value #>> '{}' from public.service_settings where key = 'matching_inactive_days'), '7',
  '7日間開いていない人には、毎晩の会話を作らない'
);
select results_eq(
  $$ select daily_sessions, max_turns from public.plan_limits where plan = 'free' $$,
  $$ values (2, 12) $$,
  '1晩に新しく話し始める人数は2人（数晩の会話。設計判断 197）、サンプル会話の長さ（12発言＝6往復）は変えない'
);

-- -----------------------------------------------------------------------------
-- しばらく開いていない人は、毎晩の対象から外す
-- -----------------------------------------------------------------------------
select set_eq(
  $$ select user_id from public.list_matching_candidates() $$,
  $$ values ('e1000000-0000-0000-0000-000000000001'::uuid), ('e2000000-0000-0000-0000-000000000002'::uuid),
            ('e4000000-0000-0000-0000-000000000004'::uuid) $$,
  '8日前に開いたきりの人は対象から外し、6日前に開いた人は対象のまま'
);

-- -----------------------------------------------------------------------------
-- 返事をしていないAIマッチングを数える（期限内の pending だけ）
-- -----------------------------------------------------------------------------
insert into public.agent_sessions (id, user_a, user_b, engine_name, engine_version, status, run_date)
values
  ('e5000000-0000-0000-0000-000000000001', 'e1000000-0000-0000-0000-000000000001',
   'e2000000-0000-0000-0000-000000000002', 'mock', '0.1.0', 'done', current_date),
  ('e5000000-0000-0000-0000-000000000002', 'e1000000-0000-0000-0000-000000000001',
   'e3000000-0000-0000-0000-000000000003', 'mock', '0.1.0', 'done', current_date),
  ('e5000000-0000-0000-0000-000000000003', 'e1000000-0000-0000-0000-000000000001',
   'e4000000-0000-0000-0000-000000000004', 'mock', '0.1.0', 'done', current_date);
insert into public.proposals (session_id, user_id, counterpart_id, status, expires_at)
values
  -- A：返事待ち2件（B・D）と、期限切れの1件（C）。B は A に「いいね」済み
  ('e5000000-0000-0000-0000-000000000001', 'e1000000-0000-0000-0000-000000000001',
   'e2000000-0000-0000-0000-000000000002', 'pending', now() + interval '1 day'),
  ('e5000000-0000-0000-0000-000000000002', 'e1000000-0000-0000-0000-000000000001',
   'e3000000-0000-0000-0000-000000000003', 'pending', now() - interval '1 hour'),
  ('e5000000-0000-0000-0000-000000000003', 'e1000000-0000-0000-0000-000000000001',
   'e4000000-0000-0000-0000-000000000004', 'pending', now() + interval '2 days'),
  ('e5000000-0000-0000-0000-000000000001', 'e2000000-0000-0000-0000-000000000002',
   'e1000000-0000-0000-0000-000000000001', 'accepted', now() + interval '1 day');
select results_eq(
  $$ select user_id, pending_proposals from public.list_matching_candidates() order by user_id $$,
  $$ values ('e1000000-0000-0000-0000-000000000001'::uuid, 2),
            ('e2000000-0000-0000-0000-000000000002'::uuid, 0),
            ('e4000000-0000-0000-0000-000000000004'::uuid, 0) $$,
  '返事をしていないAIマッチングは、期限内の返事待ちだけを数える（期限切れ・返事済みは数えない）'
);
delete from public.proposals;
delete from public.agent_sessions;

-- -----------------------------------------------------------------------------
-- しばらく開いていない人は、さがすの一覧にも出さない
-- -----------------------------------------------------------------------------
insert into public.discover_lists (user_id, candidate_ids, computed_on)
values ('e1000000-0000-0000-0000-000000000001',
        array['e2000000-0000-0000-0000-000000000002', 'e3000000-0000-0000-0000-000000000003',
              'e4000000-0000-0000-0000-000000000004']::uuid[],
        current_date);
select set_eq(
  $$ select user_id from public.discover_visible('e1000000-0000-0000-0000-000000000001') $$,
  $$ values ('e2000000-0000-0000-0000-000000000002'::uuid), ('e4000000-0000-0000-0000-000000000004'::uuid) $$,
  'さがすの一覧に、8日前に開いたきりの人は出さない'
);

-- -----------------------------------------------------------------------------
-- 開いたことを記録する（本人の分だけ・1時間に1回まで）
-- -----------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims to '{"sub":"e3000000-0000-0000-0000-000000000003","role":"authenticated"}';
select lives_ok($$ select public.touch_activity() $$, '本人は開いたことを記録できる');
reset role;
select ok(
  (select last_active_at > now() - interval '1 minute' from public.profiles
   where user_id = 'e3000000-0000-0000-0000-000000000003'),
  '開くと、最後に開いた日時が今になる'
);
select ok(
  'e3000000-0000-0000-0000-000000000003' in (select user_id from public.list_matching_candidates()),
  '開けば、また毎晩の対象に戻る'
);
select ok(
  (select last_active_at < now() - interval '7 days' from public.profiles
   where user_id = 'e4000000-0000-0000-0000-000000000004') is false
  and (select last_active_at < now() - interval '5 days' from public.profiles
       where user_id = 'e4000000-0000-0000-0000-000000000004'),
  'ほかの人の記録は変わらない'
);

-- 1時間以内に開いていれば、書き込まない
update public.profiles set last_active_at = now() - interval '10 minutes'
where user_id = 'e2000000-0000-0000-0000-000000000002';
set local role authenticated;
set local request.jwt.claims to '{"sub":"e2000000-0000-0000-0000-000000000002","role":"authenticated"}';
select public.touch_activity();
reset role;
select ok(
  (select last_active_at < now() - interval '9 minutes' from public.profiles
   where user_id = 'e2000000-0000-0000-0000-000000000002'),
  '前の記録から1時間たっていなければ、書き込まない'
);

-- 利用者は、最後に開いた日時を直接書き換えられない（毎晩の対象に居座れない）
set local role authenticated;
set local request.jwt.claims to '{"sub":"e4000000-0000-0000-0000-000000000004","role":"authenticated"}';
select throws_ok(
  $$ update public.profiles set last_active_at = now() + interval '1 year'
     where user_id = 'e4000000-0000-0000-0000-000000000004' $$,
  '42501', null,
  '最後に開いた日時は、直接書き換えられない'
);
reset role;

set local role anon;
select throws_ok($$ select public.touch_activity() $$, '42501', null,
                 'ログインしていない人は記録できない');
select throws_ok($$ select public.recently_active(now()) $$, '42501', null,
                 '判定の関数は直接呼べない');
reset role;

select * from finish();
rollback;
