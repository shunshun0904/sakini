-- さがす（設計判断 122）：一覧の絞り込み（今の状態・ブロック・会話済み・性別）と並び、本人がさがすに出ていないと
-- 使えないこと、1日に選べる人数、選んだ記録は本人だけが見られること、日次バッチの関数、ぼかした写真の後片付け、
-- 退会で消えること、毎晩のAIマッチングの対象と同じ条件か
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
delete from public.discover_bonuses;
-- 1日に選べる人数を使い切ったときを確かめやすいよう、このテストの中では1日1人にする
-- （無料の3人とログインボーナスは discover_bonus.test.sql。設計判断 123）
update public.plan_limits set daily_picks = 1 where plan = 'free';

-- 利用者：A（女性、東京、男性を希望）と、男性の B〜F・H・I、女性の G
--   B：見える（神奈川）／C：さがすに出ていない／D：お休み中／E：A をブロックした／F：A と会話済み／
--   G：女性（A の希望と合わない）／H：見える（東京、年上）／I：18歳未満の疑いの通報を受けている
-- 年齢の数を確かめる B（33歳）と H（41歳）の生年月日は、今日から数えて決める（100日前が誕生日）。
-- 固定の日付にすると、次の誕生日が来た日からテストが落ちる
create function pg_temp.born(p_years integer) returns text language sql as $$
  select ((now() at time zone 'Asia/Tokyo')::date - make_interval(years => p_years, days => 100))::date::text
$$;
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                        raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000', id::uuid, 'authenticated', 'authenticated', email, '', now(),
       '{"provider":"email","providers":["email"]}', '{}', now(), now()
from (values
  ('d1000000-0000-0000-0000-000000000001', 'discover-a@example.com'),
  ('d2000000-0000-0000-0000-000000000002', 'discover-b@example.com'),
  ('d3000000-0000-0000-0000-000000000003', 'discover-c@example.com'),
  ('d4000000-0000-0000-0000-000000000004', 'discover-d@example.com'),
  ('d5000000-0000-0000-0000-000000000005', 'discover-e@example.com'),
  ('d6000000-0000-0000-0000-000000000006', 'discover-f@example.com'),
  ('d7000000-0000-0000-0000-000000000007', 'discover-g@example.com'),
  ('d8000000-0000-0000-0000-000000000008', 'discover-h@example.com'),
  ('d9000000-0000-0000-0000-000000000009', 'discover-i@example.com')
) as u(id, email);

update public.profiles p
set display_name = v.name, gender = v.gender::public.gender, seeking_gender = v.seeking::public.gender,
    birth_date = v.birth::date, prefecture = v.pref, status = 'active', consented_at = now(),
    terms_version = '2026-11-24', questionnaire_completed_at = now(), age_verified_at = now()
from (values
  ('d1000000-0000-0000-0000-000000000001', 'あおい', 'female', 'male', '1995-04-01', '13'),
  ('d2000000-0000-0000-0000-000000000002', 'いつき', 'male', 'female', pg_temp.born(33), '14'),
  ('d3000000-0000-0000-0000-000000000003', 'うみ', 'male', 'female', '1992-01-01', '13'),
  ('d4000000-0000-0000-0000-000000000004', 'えいた', 'male', 'female', '1991-01-01', '13'),
  ('d5000000-0000-0000-0000-000000000005', 'おと', 'male', 'female', '1990-01-01', '13'),
  ('d6000000-0000-0000-0000-000000000006', 'かい', 'male', 'female', '1990-06-01', '13'),
  ('d7000000-0000-0000-0000-000000000007', 'きらり', 'female', 'male', '1994-01-01', '13'),
  ('d8000000-0000-0000-0000-000000000008', 'くう', 'male', 'female', pg_temp.born(41), '13'),
  ('d9000000-0000-0000-0000-000000000009', 'けい', 'male', 'female', '1996-01-01', '13')
) as v(id, name, gender, seeking, birth, pref)
where p.user_id = v.id::uuid;

select public.create_persona_version(
  u.id::uuid, '人物像', '{}',
  '{"interests": ["travel", "gourmet"], "values": {"life_priorities": ["family"], "marriage_intent": "within_3_years"}}',
  'template', '0.1.0')
from (values ('d1000000-0000-0000-0000-000000000001'), ('d2000000-0000-0000-0000-000000000002'),
             ('d3000000-0000-0000-0000-000000000003'), ('d4000000-0000-0000-0000-000000000004'),
             ('d5000000-0000-0000-0000-000000000005'), ('d6000000-0000-0000-0000-000000000006'),
             ('d7000000-0000-0000-0000-000000000007'), ('d8000000-0000-0000-0000-000000000008'),
             ('d9000000-0000-0000-0000-000000000009')) as u(id);

update public.profiles set discoverable = false where user_id = 'd3000000-0000-0000-0000-000000000003';
update public.profiles set status = 'paused' where user_id = 'd4000000-0000-0000-0000-000000000004';
insert into public.blocks (blocker_id, blocked_id)
values ('d5000000-0000-0000-0000-000000000005', 'd1000000-0000-0000-0000-000000000001');
insert into public.agent_sessions (user_a, user_b, engine_name, engine_version, status, run_date)
values ('d6000000-0000-0000-0000-000000000006', 'd1000000-0000-0000-0000-000000000001',
        'mock', '0.1.0', 'done', current_date);
insert into public.reports (reporter_id, reported_id, category, reason)
values ('d2000000-0000-0000-0000-000000000002', 'd9000000-0000-0000-0000-000000000009', 'minor',
        '年齢が心配');

-- H の人物像は長い（一覧では冒頭だけを出す）
update public.agent_personas set persona_text = repeat('あ', 130)
where user_id = 'd8000000-0000-0000-0000-000000000008' and is_active;

-- H の承認済みの写真と、ぼかした写し（B は写真なし）
insert into public.photos (id, user_id, storage_path, review_status)
values ('d8100000-0000-0000-0000-000000000001', 'd8000000-0000-0000-0000-000000000008',
        'd8000000-0000-0000-0000-000000000008/face.jpg', 'approved');
insert into public.photo_previews (photo_id, data_url)
values ('d8100000-0000-0000-0000-000000000001', 'data:image/jpeg;base64,AAAA');

-- A の一覧の候補（相性の高い順に H、B、C、D、E、F、G、I）
insert into public.discover_lists (user_id, candidate_ids, computed_on)
values ('d1000000-0000-0000-0000-000000000001',
        array['d8000000-0000-0000-0000-000000000008', 'd2000000-0000-0000-0000-000000000002',
              'd3000000-0000-0000-0000-000000000003', 'd4000000-0000-0000-0000-000000000004',
              'd5000000-0000-0000-0000-000000000005', 'd6000000-0000-0000-0000-000000000006',
              'd7000000-0000-0000-0000-000000000007', 'd9000000-0000-0000-0000-000000000009']::uuid[],
        current_date);

-- -----------------------------------------------------------------------------
-- 毎晩のAIマッチングの対象と、さがすに加われる人は同じ条件
-- -----------------------------------------------------------------------------
select is_empty(
  $$ select p.user_id from public.profiles p
     where (public.discover_member(p.user_id) and public.recently_active(p.last_active_at))
           <> (p.user_id in (select c.user_id from public.list_matching_candidates() c)) $$,
  'さがすに加われる人のうち最近開いている人は、毎晩のAIマッチングの対象（list_matching_candidates）と同じ（設計判断 124）'
);
select is(public.discover_member('d9000000-0000-0000-0000-000000000009'), false,
          '18歳未満の疑いの通報を受けている人は、さがすに加われない');
select is(public.discover_member('d4000000-0000-0000-0000-000000000004'), false,
          'お休み中の人は、さがすに加われない');

-- -----------------------------------------------------------------------------
-- 一覧の絞り込みと並び（A として）
-- -----------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims to '{"sub":"d1000000-0000-0000-0000-000000000001","role":"authenticated"}';

select results_eq(
  $$ select user_id, display_name, age, prefecture, photo_preview, picked
     from public.search_discover() $$,
  $$ values
     ('d8000000-0000-0000-0000-000000000008'::uuid, 'くう', 41, '13', 'data:image/jpeg;base64,AAAA', false),
     ('d2000000-0000-0000-0000-000000000002'::uuid, 'いつき', 33, '14', null::text, false) $$,
  '一覧は相性の順。さがすに出ていない人・お休み中・ブロックした人・会話済み・希望と違う性別の人・通報を受けている人は出ない'
);
select results_eq(
  $$ select intro, interests, priorities, marriage_intent from public.search_discover() $$,
  $$ values (repeat('あ', 120) || '…', array['travel', 'gourmet'], array['family'], 'within_3_years'),
            ('人物像', array['travel', 'gourmet'], array['family'], 'within_3_years') $$,
  'AI がまとめた紹介文（冒頭120字まで。長いときは「…」）と、あなたのAIの趣味・大切にしていること・結婚についての考えを返す'
);
select is(
  (select photo_id from public.search_discover(p_limit => 1)),
  'd8100000-0000-0000-0000-000000000001'::uuid,
  '1枚目の承認済みの写真の ID を返す（ぼかした写しがないとき、サーバーが作るため）'
);
select results_eq(
  $$ select user_id from public.search_discover(p_min_age => 30, p_max_age => 35) $$,
  $$ values ('d2000000-0000-0000-0000-000000000002'::uuid) $$,
  '年齢で絞れる'
);
select results_eq(
  $$ select user_id from public.search_discover(p_prefecture => '13') $$,
  $$ values ('d8000000-0000-0000-0000-000000000008'::uuid) $$,
  '居住地で絞れる'
);
select results_eq(
  $$ select user_id from public.search_discover(p_limit => 1, p_offset => 1) $$,
  $$ values ('d2000000-0000-0000-0000-000000000002'::uuid) $$,
  'ページに分けて読める'
);

select results_eq(
  $$ select status::text, eligible, listed, prepared, daily_picks, picks_today
     from public.discover_status() $$,
  $$ values ('active', true, true, true, 1, 0) $$,
  '本人の状態：さがすに加われ、出ていて、一覧ができている。このテストでは1日1人'
);

-- 利用者は表を直接読み書きできない
select throws_ok($$ select * from public.discover_lists $$, '42501', null,
                 '一覧の候補は直接読めない（絞ってから返す）');
select throws_ok($$ select * from public.picks $$, '42501', null, '選んだ記録は直接読めない');
select throws_ok(
  $$ insert into public.picks (picker_id, target_id)
     values ('d1000000-0000-0000-0000-000000000001', 'd3000000-0000-0000-0000-000000000003') $$,
  '42501', null,
  '選んだ記録は直接書けない（一覧に出ていない人を選べないように）'
);
select throws_ok($$ select * from public.photo_previews $$, '42501', null,
                 'ぼかした写真の表は直接読めない');
select throws_ok(
  $$ select public.discover_visible('d1000000-0000-0000-0000-000000000001') $$,
  '42501', null,
  '絞り込みの関数は直接呼べない（ほかの人の一覧を読めない）'
);
select throws_ok(
  $$ select public.list_queued_picks() $$, '42501', null, 'バッチの関数は呼べない'
);

-- -----------------------------------------------------------------------------
-- お相手を選ぶ
-- -----------------------------------------------------------------------------
select throws_ok(
  $$ select * from public.create_pick('d3000000-0000-0000-0000-000000000003') $$,
  'P0002', null,
  'さがすに出ていない人は選べない'
);
select throws_ok(
  $$ select * from public.create_pick('d6000000-0000-0000-0000-000000000006') $$,
  'P0002', null,
  'すでに AI が話した人は選べない'
);
select throws_ok(
  $$ select * from public.create_pick('d5000000-0000-0000-0000-000000000005') $$,
  'P0002', null,
  'ブロックし合っている人は選べない'
);
select is(
  (select picks_left from public.create_pick('d2000000-0000-0000-0000-000000000002')),
  0,
  '一覧の人を選べる（このテストでは1日1人なので、残りは0人）'
);
select throws_ok(
  $$ select * from public.create_pick('d2000000-0000-0000-0000-000000000002') $$,
  '23505', null,
  '会話を待っている人は、もう一度選べない'
);
select throws_ok(
  $$ select * from public.create_pick('d8000000-0000-0000-0000-000000000008') $$,
  '54000', null,
  '1日に選べる人数を超えては選べない'
);
select results_eq(
  $$ select user_id, picked from public.search_discover() $$,
  $$ values ('d8000000-0000-0000-0000-000000000008'::uuid, false),
            ('d2000000-0000-0000-0000-000000000002'::uuid, true) $$,
  '一覧に、選んだ人の印が付く'
);
select results_eq(
  $$ select target_id, display_name, age, prefecture, status, proposal_id from public.list_my_picks() $$,
  $$ values ('d2000000-0000-0000-0000-000000000002'::uuid, 'いつき', 33, '14', 'queued', null::uuid) $$,
  '自分が選んだお相手の一覧'
);
select is((select picks_today from public.discover_status()), 1, '今日選んだ人数を数える');

-- 選ばれた人（B）からは、選ばれたことが見えない
set local request.jwt.claims to '{"sub":"d2000000-0000-0000-0000-000000000002","role":"authenticated"}';
select is_empty($$ select * from public.list_my_picks() $$, '選ばれた人には、選ばれたことが見えない');
select results_eq(
  $$ select eligible, listed, prepared from public.discover_status() $$,
  $$ values (true, true, false) $$,
  '一覧の候補がまだない人は、準備中'
);
select is_empty($$ select * from public.search_discover() $$, '一覧の候補がなければ、何も出ない');

-- 本人がさがすに出ていなければ、使えない（見る人は見られる）
set local request.jwt.claims to '{"sub":"d1000000-0000-0000-0000-000000000001","role":"authenticated"}';
update public.profiles set discoverable = false where user_id = 'd1000000-0000-0000-0000-000000000001';
select is(
  (select discoverable from public.profiles where user_id = 'd1000000-0000-0000-0000-000000000001'),
  false,
  '本人は、さがすに出るかを自分で変えられる'
);
select is_empty($$ select * from public.search_discover() $$, 'さがすに出ていない人には、一覧も出ない');
select throws_ok(
  $$ select * from public.create_pick('d8000000-0000-0000-0000-000000000008') $$,
  '42501', null,
  'さがすに出ていない人は、お相手を選べない'
);
update public.profiles set discoverable = true where user_id = 'd1000000-0000-0000-0000-000000000001';

set local role anon;
select throws_ok($$ select * from public.search_discover() $$, '42501', null,
                 'ログインしていない人は一覧を読めない');
select throws_ok(
  $$ select * from public.create_pick('d2000000-0000-0000-0000-000000000002') $$,
  '42501', null,
  'ログインしていない人は選べない'
);
reset role;

-- -----------------------------------------------------------------------------
-- 日次バッチ：選んだお相手との会話を作る・作れない記録を閉じる・古い記録を消す
-- -----------------------------------------------------------------------------
select results_eq(
  $$ select picker_id, target_id, target_discoverable from public.list_queued_picks() $$,
  $$ values ('d1000000-0000-0000-0000-000000000001'::uuid,
             'd2000000-0000-0000-0000-000000000002'::uuid, true) $$,
  'バッチは、会話を待っている選んだ記録を読む'
);

select is(
  public.schedule_picks(jsonb_build_array(jsonb_build_object(
    'pick_ids', (select jsonb_agg(id) from public.picks where target_id = 'd2000000-0000-0000-0000-000000000002'),
    'user_a', 'd1000000-0000-0000-0000-000000000001',
    'user_b', 'd2000000-0000-0000-0000-000000000002',
    'persona_a_id', (select id from public.agent_personas
                     where user_id = 'd1000000-0000-0000-0000-000000000001' and is_active),
    'persona_b_id', (select id from public.agent_personas
                     where user_id = 'd2000000-0000-0000-0000-000000000002' and is_active),
    'engine_name', 'mock', 'engine_version', '0.1.0', 'run_date', current_date
  ))),
  1,
  '選んだお相手との会話を作る'
);
select results_eq(
  $$ select k.status::text, s.status::text, s.user_a, s.user_b
     from public.picks k join public.agent_sessions s on s.id = k.session_id
     where k.target_id = 'd2000000-0000-0000-0000-000000000002' $$,
  $$ values ('scheduled', 'queued', 'd1000000-0000-0000-0000-000000000001'::uuid,
             'd2000000-0000-0000-0000-000000000002'::uuid) $$,
  '選んだ記録に、作った会話が結び付く'
);

-- H を選んだ記録を、ブロックしたあとに会話にしようとしても作らない
insert into public.picks (id, picker_id, target_id)
values ('d9100000-0000-0000-0000-000000000001', 'd1000000-0000-0000-0000-000000000001',
        'd8000000-0000-0000-0000-000000000008');
insert into public.blocks (blocker_id, blocked_id)
values ('d8000000-0000-0000-0000-000000000008', 'd1000000-0000-0000-0000-000000000001');
select is(
  public.schedule_picks(jsonb_build_array(jsonb_build_object(
    'pick_ids', jsonb_build_array('d9100000-0000-0000-0000-000000000001'),
    'user_a', 'd1000000-0000-0000-0000-000000000001',
    'user_b', 'd8000000-0000-0000-0000-000000000008',
    'engine_name', 'mock', 'engine_version', '0.1.0', 'run_date', current_date
  ))),
  0,
  'ブロックし合っている組は、会話を作らない'
);
select is(
  (select status::text from public.picks where id = 'd9100000-0000-0000-0000-000000000001'),
  'skipped',
  '作れなかった記録は skipped になる'
);
delete from public.blocks where blocker_id = 'd8000000-0000-0000-0000-000000000008';

set local role authenticated;
set local request.jwt.claims to '{"sub":"d1000000-0000-0000-0000-000000000001","role":"authenticated"}';
select results_eq(
  $$ select target_id, status from public.list_my_picks() order by created_at, status $$,
  $$ values ('d2000000-0000-0000-0000-000000000002'::uuid, 'scheduled'),
            ('d8000000-0000-0000-0000-000000000008'::uuid, 'skipped') $$,
  '会話を作った記録は scheduled、作れなかった記録は skipped'
);
select results_eq(
  $$ select user_id from public.search_discover() $$,
  $$ values ('d8000000-0000-0000-0000-000000000008'::uuid) $$,
  '会話を作ったお相手は、一覧から消える'
);
reset role;

-- 会話が済み、提案ができると、talked と提案の ID が返る
update public.agent_sessions set status = 'done'
where user_a = 'd1000000-0000-0000-0000-000000000001' and user_b = 'd2000000-0000-0000-0000-000000000002';
insert into public.proposals (id, session_id, user_id, counterpart_id, expires_at)
select 'd9200000-0000-0000-0000-000000000001', s.id, 'd1000000-0000-0000-0000-000000000001',
       'd2000000-0000-0000-0000-000000000002', now() + interval '72 hours'
from public.agent_sessions s
where s.user_a = 'd1000000-0000-0000-0000-000000000001' and s.user_b = 'd2000000-0000-0000-0000-000000000002';

set local role authenticated;
set local request.jwt.claims to '{"sub":"d1000000-0000-0000-0000-000000000001","role":"authenticated"}';
select results_eq(
  $$ select status, proposal_id from public.list_my_picks()
     where target_id = 'd2000000-0000-0000-0000-000000000002' $$,
  $$ values ('talked', 'd9200000-0000-0000-0000-000000000001'::uuid) $$,
  'AI が話してAIマッチングしたら、talked と提案の ID'
);
reset role;

-- 作れない記録をまとめて閉じる
insert into public.picks (id, picker_id, target_id)
values ('d9100000-0000-0000-0000-000000000002', 'd1000000-0000-0000-0000-000000000001',
        'd8000000-0000-0000-0000-000000000008');
select is(public.skip_picks(array['d9100000-0000-0000-0000-000000000002']::uuid[]), 1,
          '会話を作れない記録を skipped にする');
select is(public.skip_picks(array['d9100000-0000-0000-0000-000000000002']::uuid[]), 0,
          'すでに閉じた記録は数えない');

-- 済んでから30日たった記録を消す
update public.picks set processed_at = now() - interval '31 days'
where id = 'd9100000-0000-0000-0000-000000000001';
select is(public.prune_picks(), 1, '済んでから30日たった記録を消す');
select is(
  (select count(*)::int from public.picks where id = 'd9100000-0000-0000-0000-000000000001'), 0,
  '消した記録は残らない'
);

-- 一覧の候補を保存する（並びを保つ）・作り直さなかった人の一覧を消す
select is(
  public.save_discover_lists(current_date + 1, jsonb_build_array(
    jsonb_build_object('user_id', 'd2000000-0000-0000-0000-000000000002',
                       'candidate_ids', jsonb_build_array('d7000000-0000-0000-0000-000000000007',
                                                          'd1000000-0000-0000-0000-000000000001')),
    jsonb_build_object('user_id', 'd0000000-0000-0000-0000-000000000000',
                       'candidate_ids', jsonb_build_array('d1000000-0000-0000-0000-000000000001'))
  )),
  1,
  '一覧の候補を保存する（もういない人の分は飛ばす）'
);
select is(
  (select candidate_ids from public.discover_lists where user_id = 'd2000000-0000-0000-0000-000000000002'),
  array['d7000000-0000-0000-0000-000000000007', 'd1000000-0000-0000-0000-000000000001']::uuid[],
  '候補の並び（相性の順）を保つ'
);
select is(public.prune_discover_lists(current_date + 1), 1,
          '今夜作り直さなかった人（A）の一覧を消す');
select is(
  (select array_agg(user_id) from public.discover_lists),
  array['d2000000-0000-0000-0000-000000000002']::uuid[],
  '作り直した人の一覧だけが残る'
);

-- -----------------------------------------------------------------------------
-- ぼかした写真：承認を外したら消える。写真を消すと一緒に消える
-- -----------------------------------------------------------------------------
savepoint before_preview;
update public.photos set review_status = 'rejected' where id = 'd8100000-0000-0000-0000-000000000001';
select is(
  (select count(*)::int from public.photo_previews where photo_id = 'd8100000-0000-0000-0000-000000000001'), 0,
  '承認を外した写真（運営の非表示など）の、ぼかした写しは消える'
);
rollback to savepoint before_preview;
delete from public.photos where id = 'd8100000-0000-0000-0000-000000000001';
select is(
  (select count(*)::int from public.photo_previews where photo_id = 'd8100000-0000-0000-0000-000000000001'), 0,
  '写真を消すと、ぼかした写しも消える'
);

-- -----------------------------------------------------------------------------
-- 退会：選んだ・選ばれた記録と、一覧の候補も消える
-- -----------------------------------------------------------------------------
insert into public.picks (picker_id, target_id)
values ('d8000000-0000-0000-0000-000000000008', 'd2000000-0000-0000-0000-000000000002');
select ok(
  (select count(*) from public.purge_user_data('d2000000-0000-0000-0000-000000000002')) >= 0,
  '退会の処理が終わる'
);
select is(
  (select count(*)::int from public.picks
   where 'd2000000-0000-0000-0000-000000000002' in (picker_id, target_id)),
  0,
  '退会した人を選んだ記録・退会した人が選んだ記録は消える'
);
select is(
  (select count(*)::int from public.discover_lists where user_id = 'd2000000-0000-0000-0000-000000000002'),
  0,
  '退会した人の一覧の候補は消える'
);

select * from finish();
rollback;
