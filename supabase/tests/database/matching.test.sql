-- マッチング（M3）の関数：バッチの対象者と除外、セッションの完了と提案、回答とマッチ成立、表示用の関数
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

-- ローカルで E2E などのデータが残っていても結果が変わらないよう、このトランザクションの中だけ
-- 既存の利用者を対象から外し、会話・通報・ブロックを消す（最後に rollback するので実際のデータは残る）
update public.profiles set status = 'paused' where status = 'active';
delete from public.agent_sessions;
delete from public.blocks;
delete from public.reports;
-- 提供エリアの外の人を対象にしないことを確かめるため、このトランザクションの中だけ一都三県に絞る
-- （初期値は全国。運営が管理画面で絞ったときの動き）
update public.service_settings set value = '["11", "12", "13", "14"]'
where key = 'service_area_prefectures';

-- 利用者：A（女性、東京）、B（男性、神奈川）、C（男性、東京、年齢確認前）、D（男性、大阪＝エリア外）
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                        raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000', id::uuid, 'authenticated', 'authenticated', email, '', now(),
       '{"provider":"email","providers":["email"]}', '{}', now(), now()
from (values
  ('11111111-1111-1111-1111-111111111111', 'a@example.com'),
  ('22222222-2222-2222-2222-222222222222', 'b@example.com'),
  ('33333333-3333-3333-3333-333333333333', 'c@example.com'),
  ('44444444-4444-4444-4444-444444444444', 'd@example.com')
) as u(id, email);

update public.profiles p
set display_name = v.name, gender = v.gender::public.gender, seeking_gender = v.seeking::public.gender,
    birth_date = v.birth::date, prefecture = v.pref, status = 'active', consented_at = now(),
    terms_version = '2026-11-23', questionnaire_completed_at = now(),
    age_verified_at = case when v.verified then now() end
from (values
  ('11111111-1111-1111-1111-111111111111', 'ひより', 'female', 'male', '1995-04-01', '13', true),
  ('22222222-2222-2222-2222-222222222222', 'みなと', 'male', 'female', '1993-08-15', '14', true),
  ('33333333-3333-3333-3333-333333333333', 'そら', 'male', 'female', '1990-01-01', '13', false),
  ('44444444-4444-4444-4444-444444444444', 'はる', 'male', 'female', '1991-01-01', '27', true)
) as v(id, name, gender, seeking, birth, pref, verified)
where p.user_id = v.id::uuid;

select public.create_persona_version(id::uuid, '人物像', '{}', '{}', 'template', '0.1.0')
from (values ('11111111-1111-1111-1111-111111111111'), ('22222222-2222-2222-2222-222222222222'),
             ('33333333-3333-3333-3333-333333333333'), ('44444444-4444-4444-4444-444444444444')) as u(id);

-- -----------------------------------------------------------------------------
-- 対象者の抽出（女性は承認済みの写真が必要なので、ひよりには写真を用意する）
-- -----------------------------------------------------------------------------
insert into public.photos (user_id, storage_path, review_status)
values ('11111111-1111-1111-1111-111111111111', '11111111-1111-1111-1111-111111111111/a.jpg', 'approved');
select is(
  (select array_agg(display_name order by display_name) from public.list_matching_candidates()),
  array['ひより', 'みなと'],
  '対象者は、提供エリア内で年齢確認済みの利用中の人だけ（年齢確認前のそら、エリア外のはるは除く）'
);

-- -----------------------------------------------------------------------------
-- セッションの作成（同じペアは作らない）と除外ペア
-- -----------------------------------------------------------------------------
select is(
  public.create_agent_sessions(jsonb_build_array(
    jsonb_build_object('user_a', '11111111-1111-1111-1111-111111111111', 'user_b', '22222222-2222-2222-2222-222222222222',
                       'engine_name', 'mock', 'engine_version', '0.1.0', 'run_date', '2026-11-24'),
    jsonb_build_object('user_a', '22222222-2222-2222-2222-222222222222', 'user_b', '11111111-1111-1111-1111-111111111111',
                       'engine_name', 'mock', 'engine_version', '0.1.0', 'run_date', '2026-11-24')
  )),
  1,
  '順序を入れ替えた同じペアは1件だけ作られる'
);

select is(
  (select count(*) from public.list_excluded_pairs()
   where user_x = '11111111-1111-1111-1111-111111111111' and user_y = '22222222-2222-2222-2222-222222222222'),
  1::bigint,
  '会話したペアは除外ペアに入る'
);

-- -----------------------------------------------------------------------------
-- セッションの完了：双方 OK なら両者に提案ができる
-- -----------------------------------------------------------------------------
select is(
  (select count(*) from public.complete_agent_session(
     (select id from public.agent_sessions limit 1),
     '[{"turn":0,"speaker":"a","content":"こんにちは"},{"turn":1,"speaker":"b","content":"はじめまして"}]',
     '[{"side":"a","decision":"ok","score":0.8,"reasons":["話が広がった"]},
       {"side":"b","decision":"ok","score":0.7,"reasons":["価値観が近い"]}]',
     '{"total_tokens": 1234}', true, 72)),
  2::bigint,
  '双方 OK なら提案が2件（両者の分）できる'
);

select is(
  (select status::text from public.agent_sessions limit 1),
  'done',
  'セッションは done になる'
);

select is(public.tokens_used_on('2026-11-24'), 1234::bigint, 'その日のトークン数を合計できる');

select is(
  (select array_agg(distinct compatibility) from public.proposals),
  array[0.750]::numeric[],
  '提案の相性は、2人の AI の判定の点数の平均（両者の提案で同じ。設計判断 90）'
);

select throws_ok(
  $$ select * from public.complete_agent_session((select id from public.agent_sessions limit 1),
       '[]', '[]', '{}', true, 72) $$,
  '55000', 'session already completed',
  '完了したセッションは二重に保存しない'
);

-- -----------------------------------------------------------------------------
-- 表示用：提案の相手
-- -----------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims to '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}';
select is(
  (select display_name || '/' || prefecture || '/' || my_side::text
   from public.get_proposal_counterpart((select id from public.proposals limit 1))),
  'みなと/14/a',
  'A は自分宛ての提案の相手（名前・居住地）と自分の側を取得できる'
);
select is(
  (select cardinality(interests) from public.get_proposal_counterpart((select id from public.proposals limit 1))),
  0,
  '相手の趣味は配列で返る（テストのペルソナには趣味がない）'
);
select is(
  (select compatibility from public.list_my_proposals()),
  0.750,
  '自分宛ての提案の一覧に、相性が出る'
);
select is(
  (select reasons from public.agent_judgments),
  '["話が広がった"]'::jsonb,
  '自分の側の判定の理由は読める'
);
select throws_ok(
  $$ select score from public.agent_judgments $$,
  '42501', null,
  '判定の点数は読めない（自分の点数と相性の平均から、お相手の AI の点数が分かってしまうため）'
);
select throws_ok(
  $$ select public.persona_interests(null, '22222222-2222-2222-2222-222222222222') $$,
  '42501', null,
  '利用者は趣味を引く関数を直接呼べない'
);
select is(
  (select count(*) from public.get_proposal_counterpart(
     (select id from public.proposals where user_id = '22222222-2222-2222-2222-222222222222'))),
  0::bigint,
  'A は B 宛ての提案の相手を取得できない'
);
select throws_ok(
  $$ select * from public.respond_to_proposal((select id from public.proposals limit 1),
       '11111111-1111-1111-1111-111111111111', true, 4::smallint) $$,
  '42501', null,
  '利用者は回答関数を直接呼べない（API 経由のみ）'
);
reset role;

-- -----------------------------------------------------------------------------
-- 回答とマッチ成立
-- -----------------------------------------------------------------------------
select throws_ok(
  $$ select * from public.respond_to_proposal(
       (select id from public.proposals where user_id = '11111111-1111-1111-1111-111111111111'),
       '11111111-1111-1111-1111-111111111111', true, 9::smallint) $$,
  '22023', null,
  '本人らしさの評価は1〜5'
);

select throws_ok(
  $$ select * from public.respond_to_proposal(
       (select id from public.proposals where user_id = '11111111-1111-1111-1111-111111111111'),
       '22222222-2222-2222-2222-222222222222', true, 4::smallint) $$,
  'P0002', 'proposal not found',
  '他人の提案には回答できない'
);

select is(
  (select status::text || '/' || coalesce(match_id::text, 'なし') from public.respond_to_proposal(
     (select id from public.proposals where user_id = '11111111-1111-1111-1111-111111111111'),
     '11111111-1111-1111-1111-111111111111', true, 4::smallint)),
  'accepted/なし',
  '片方だけが「会ってみたい」ではマッチしない'
);

select isnt(
  (select match_id from public.respond_to_proposal(
     (select id from public.proposals where user_id = '22222222-2222-2222-2222-222222222222' and counterpart_id = '11111111-1111-1111-1111-111111111111'),
     '22222222-2222-2222-2222-222222222222', true, 5::smallint)),
  null,
  '双方が「会ってみたい」ならマッチが成立する'
);

select is((select count(*) from public.matches), 1::bigint, 'マッチは1件');

set local role authenticated;
set local request.jwt.claims to '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}';
select is(
  (select counterpart_name || '/' || status::text || '/' || (match_id is not null)::text
   from public.list_my_proposals()),
  'みなと/accepted/true',
  'A の提案一覧に、相手の名前・自分の回答・マッチの有無が出る'
);
select is(
  (select my_reasons from public.list_my_proposals()),
  '["話が広がった"]'::jsonb,
  'A の提案一覧には、A 側の判定の理由だけが出る'
);
reset role;

-- 通報に付けるマッチは2人のものだけ
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                        raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
values ('00000000-0000-0000-0000-000000000000', '55555555-5555-5555-5555-555555555555', 'authenticated',
        'authenticated', 'e@example.com', '', now(), '{"provider":"email","providers":["email"]}', '{}', now(), now());
select public.create_agent_sessions(jsonb_build_array(
  jsonb_build_object('user_a', '55555555-5555-5555-5555-555555555555', 'user_b', '22222222-2222-2222-2222-222222222222',
                     'engine_name', 'mock', 'engine_version', '0.1.0', 'run_date', '2026-11-24')));
select public.complete_agent_session(
  (select id from public.agent_sessions where user_a = '55555555-5555-5555-5555-555555555555'),
  '[]', '[]', '{}', true, 72);
select set_config('test.match_id', (select id::text from public.matches limit 1), true);
set local role authenticated;
set local request.jwt.claims to '{"sub":"55555555-5555-5555-5555-555555555555","role":"authenticated"}';
select throws_ok(
  $$ insert into public.reports (reporter_id, reported_id, match_id, reason)
     values ('55555555-5555-5555-5555-555555555555', '22222222-2222-2222-2222-222222222222',
             current_setting('test.match_id')::uuid, '不適切な発言') $$,
  '42501', null,
  '他人同士のマッチを付けて通報することはできない（運営が他人の会話を読めてしまうため）'
);
select lives_ok(
  $$ insert into public.reports (reporter_id, reported_id, reason)
     values ('55555555-5555-5555-5555-555555555555', '22222222-2222-2222-2222-222222222222', '提案の内容が不適切') $$,
  '提案で関わった相手は、マッチを付けずに通報できる'
);
reset role;

select throws_ok(
  $$ select * from public.respond_to_proposal(
       (select id from public.proposals where user_id = '22222222-2222-2222-2222-222222222222' and counterpart_id = '11111111-1111-1111-1111-111111111111'),
       '22222222-2222-2222-2222-222222222222', false, 3::smallint) $$,
  '55000', 'proposal already answered',
  '回答済みの提案には再回答できない'
);

-- -----------------------------------------------------------------------------
-- 表示用：マッチの一覧と未読数、既読
-- -----------------------------------------------------------------------------
insert into public.messages (match_id, sender_id, body)
select id, '22222222-2222-2222-2222-222222222222', 'はじめまして！' from public.matches;

set local role authenticated;
set local request.jwt.claims to '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}';
select is(
  (select counterpart_name || '/' || last_message || '/' || unread_count::text from public.list_my_matches()),
  'みなと/はじめまして！/1',
  'A のマッチ一覧に相手の名前、最後のメッセージ、未読数が出る'
);
select is(public.unread_message_count(), 1, 'A の画面上部の未読数は1');
select lives_ok(
  $$ select public.mark_match_read((select match_id from public.list_my_matches() limit 1)) $$,
  'A は既読にできる'
);
select is((select unread_count from public.list_my_matches()), 0, '既読にすると未読は0');
select is(public.unread_message_count(), 0, '既読にすると画面上部の未読数も0');
select is(
  (select counterpart_name from public.get_match_detail((select match_id from public.list_my_matches() limit 1))),
  'みなと',
  'A はマッチの相手の名前を取得できる'
);
reset role;

set local role authenticated;
set local request.jwt.claims to '{"sub":"33333333-3333-3333-3333-333333333333","role":"authenticated"}';
select is((select count(*) from public.list_my_matches()), 0::bigint, '当事者でない C にはマッチが見えない');
select is(
  (select count(*) from public.get_match_detail((select id from public.matches limit 1))),
  0::bigint,
  '当事者でない C はマッチの詳細を取得できない'
);
reset role;

-- -----------------------------------------------------------------------------
-- 期限切れ
-- -----------------------------------------------------------------------------
select public.create_agent_sessions(jsonb_build_array(
  jsonb_build_object('user_a', '11111111-1111-1111-1111-111111111111', 'user_b', '44444444-4444-4444-4444-444444444444',
                     'engine_name', 'mock', 'engine_version', '0.1.0', 'run_date', '2026-11-24')));
select public.complete_agent_session(
  (select id from public.agent_sessions where user_b = '44444444-4444-4444-4444-444444444444'),
  '[]', '[]', '{}', true, 1);
update public.proposals set expires_at = now() - interval '1 minute'
where counterpart_id = '44444444-4444-4444-4444-444444444444';
select is(public.expire_proposals(), 1, '期限切れの提案を expired にする（1件）');

update public.proposals set status = 'pending', expires_at = now() - interval '1 minute'
where user_id = '11111111-1111-1111-1111-111111111111' and counterpart_id = '44444444-4444-4444-4444-444444444444';
select is(
  (select status::text from public.respond_to_proposal(
     (select id from public.proposals where user_id = '11111111-1111-1111-1111-111111111111' and counterpart_id = '44444444-4444-4444-4444-444444444444'),
     '11111111-1111-1111-1111-111111111111', true, 3::smallint)),
  'expired',
  '期限を過ぎた提案に回答すると expired が返る'
);
select is(
  (select status::text from public.proposals where user_id = '11111111-1111-1111-1111-111111111111' and counterpart_id = '44444444-4444-4444-4444-444444444444'),
  'expired',
  '期限を過ぎた提案は expired のまま残る'
);

-- -----------------------------------------------------------------------------
-- ブロック
-- -----------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims to '{"sub":"33333333-3333-3333-3333-333333333333","role":"authenticated"}';
select throws_ok(
  $$ select public.block_user('22222222-2222-2222-2222-222222222222') $$,
  'P0002', 'counterpart not found',
  '提案やマッチで関わっていない相手はブロックできない'
);
reset role;

set local role authenticated;
set local request.jwt.claims to '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}';
select throws_ok(
  $$ select public.block_user('11111111-1111-1111-1111-111111111111') $$,
  '22023', 'invalid counterpart',
  '自分自身はブロックできない'
);
select lives_ok($$ select public.block_user('22222222-2222-2222-2222-222222222222') $$, 'A はマッチした B をブロックできる');
select lives_ok($$ select public.block_user('22222222-2222-2222-2222-222222222222') $$, '二度ブロックしてもエラーにならない');
select throws_ok(
  $$ select public.suspend_user('22222222-2222-2222-2222-222222222222') $$,
  '42501', null,
  '利用者は利用停止の関数を呼べない'
);
reset role;

select is((select status::text from public.matches limit 1), 'closed', 'ブロックするとマッチは終了する');

set local role authenticated;
set local request.jwt.claims to '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}';
select is((select count(*) from public.list_my_matches()), 0::bigint, 'ブロックした相手は、自分のマッチの一覧に出ない');
select is(
  (select count(*) from public.list_my_proposals() where counterpart_id = '22222222-2222-2222-2222-222222222222'),
  0::bigint,
  'ブロックした相手は、自分の提案の一覧に出ない'
);
reset role;

set local role authenticated;
set local request.jwt.claims to '{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated"}';
select is(
  (select status::text from public.list_my_matches() where counterpart_id = '11111111-1111-1111-1111-111111111111'),
  'closed',
  'ブロックされた側には、終了したマッチとして残る（ブロックされたことは分からない）'
);
select is(
  (select match_status::text from public.list_my_proposals() where counterpart_id = '11111111-1111-1111-1111-111111111111'),
  'closed',
  'ブロックされた側の提案の一覧では、マッチの状態が終了になる'
);
reset role;

set local role authenticated;
set local request.jwt.claims to '{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated"}';
select throws_ok(
  $$ insert into public.messages (match_id, sender_id, body)
     select id, '22222222-2222-2222-2222-222222222222', 'まだ話したいです' from public.matches $$,
  '42501', null,
  '終了したマッチにはメッセージを送れない'
);
reset role;

-- 会話の途中でブロックされた組には、双方 OK でも提案を作らない
select public.create_agent_sessions(jsonb_build_array(
  jsonb_build_object('user_a', '22222222-2222-2222-2222-222222222222', 'user_b', '33333333-3333-3333-3333-333333333333',
                     'engine_name', 'mock', 'engine_version', '0.1.0', 'run_date', '2026-11-24')));
insert into public.blocks (blocker_id, blocked_id) values ('33333333-3333-3333-3333-333333333333', '22222222-2222-2222-2222-222222222222');
select is(
  (select count(*) from public.complete_agent_session(
     (select id from public.agent_sessions where user_a = '22222222-2222-2222-2222-222222222222' and user_b = '33333333-3333-3333-3333-333333333333'),
     '[]',
     '[{"side":"a","decision":"ok","score":0.9,"reasons":[]},{"side":"b","decision":"ok","score":0.9,"reasons":[]}]',
     '{}', true, 72)),
  0::bigint,
  'ブロック関係にある組には提案を作らない'
);

-- -----------------------------------------------------------------------------
-- 利用停止（運営）
-- -----------------------------------------------------------------------------
select public.create_agent_sessions(jsonb_build_array(
  jsonb_build_object('user_a', '33333333-3333-3333-3333-333333333333', 'user_b', '44444444-4444-4444-4444-444444444444',
                     'engine_name', 'mock', 'engine_version', '0.1.0', 'run_date', '2026-11-24'),
  jsonb_build_object('user_a', '22222222-2222-2222-2222-222222222222', 'user_b', '44444444-4444-4444-4444-444444444444',
                     'engine_name', 'mock', 'engine_version', '0.1.0', 'run_date', '2026-11-24')));
select public.complete_agent_session(
  (select id from public.agent_sessions where user_a = '33333333-3333-3333-3333-333333333333' and user_b = '44444444-4444-4444-4444-444444444444'),
  '[]', '[]', '{}', true, 72);
select lives_ok($$ select public.suspend_user('44444444-4444-4444-4444-444444444444') $$, '運営（service role）は利用者を利用停止にできる');
select is(
  (select status::text from public.profiles where user_id = '44444444-4444-4444-4444-444444444444'),
  'banned',
  '利用停止にした利用者は banned になる'
);
select is(
  (select count(*) from public.proposals where '44444444-4444-4444-4444-444444444444' in (user_id, counterpart_id) and status = 'pending'),
  0::bigint,
  '利用停止にした利用者に関わる未回答の提案は期限切れになる'
);
select is(
  (select count(*) from public.agent_sessions where '44444444-4444-4444-4444-444444444444' in (user_a, user_b) and status = 'queued'),
  0::bigint,
  '利用停止にした利用者の未実行の会話は取り消す'
);

-- -----------------------------------------------------------------------------
-- 管理画面の集計
-- -----------------------------------------------------------------------------
update public.agent_sessions set run_date = (now() at time zone 'Asia/Tokyo')::date;
select is(
  (select done::text || '/' || proposal_pairs::text || '/' || matches::text || '/' || total_tokens::text
   from public.batch_daily_summary(14)),
  '5/4/1/1234',
  '日ごとに、完了した会話・提案を作った会話・マッチ・トークン数を集計する'
);
set local role authenticated;
set local request.jwt.claims to '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}';
select throws_ok($$ select * from public.batch_daily_summary(14) $$, '42501', null, '利用者は集計を見られない');
reset role;

select * from finish();
rollback;
