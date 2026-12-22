-- 数晩の会話（設計判断 197）：AIマッチング（1晩目に提案を作る）→ AI どうしの数晩の会話 → 人が本マッチング
--   その晩の発言を見える時刻とともに残す・本人に見える範囲（RLS）・いいねの解禁・AIの感想・会話を止めるきっかけ
--   （本マッチング・ブロック・利用停止）・作れなかったときと止まったままのとき・知らせ・トークンの数え方・前の流れとの共存
-- バッチの日は 2099 年の固定の日にし（いつ流しても「いいねの前」になる）、見える時刻は now() からの相対で作る
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

-- ローカルで E2E などのデータが残っていても結果が変わらないよう、このトランザクションの中だけ
-- 既存の利用者を対象から外し、会話・通報・ブロック・プッシュ通知の宛先を消す（最後に rollback する）
update public.profiles set status = 'paused' where status = 'active';
delete from public.agent_sessions;
delete from public.blocks;
delete from public.reports;
delete from public.push_tokens;

-- 利用者（女性 a・d・e・g・i、男性 b・c・f・h・j）
create function pg_temp.u(p text) returns uuid language sql immutable as $$
  select case p
    when 'a' then '7a1c0000-0000-4000-8000-00000000000a'
    when 'b' then '7a1c0000-0000-4000-8000-00000000000b'
    when 'c' then '7a1c0000-0000-4000-8000-00000000000c'
    when 'd' then '7a1c0000-0000-4000-8000-00000000000d'
    when 'e' then '7a1c0000-0000-4000-8000-00000000000e'
    when 'f' then '7a1c0000-0000-4000-8000-00000000000f'
    when 'g' then '7a1c0000-0000-4000-8000-000000000010'
    when 'h' then '7a1c0000-0000-4000-8000-000000000011'
    when 'i' then '7a1c0000-0000-4000-8000-000000000012'
    when 'j' then '7a1c0000-0000-4000-8000-000000000013'
  end::uuid;
$$;

-- 2人の会話
create function pg_temp.sid(p_x text, p_y text) returns uuid language sql stable as $$
  select s.id from public.agent_sessions s
  where least(s.user_a, s.user_b) = least(pg_temp.u(p_x), pg_temp.u(p_y))
    and greatest(s.user_a, s.user_b) = greatest(pg_temp.u(p_x), pg_temp.u(p_y));
$$;

-- その会話の、p_user 宛ての提案
create function pg_temp.pid(p_x text, p_y text, p_user text) returns uuid language sql stable as $$
  select pr.id from public.proposals pr
  where pr.session_id = pg_temp.sid(p_x, p_y) and pr.user_id = pg_temp.u(p_user);
$$;

-- ワーカーが1晩目を始めたところ（日次バッチが作り、プランの晩の数と発言の数・人物像を入れて running にする）
create function pg_temp.start_talk(p_x text, p_y text, p_run_date date) returns uuid language sql as $$
  insert into public.agent_sessions (user_a, user_b, persona_a_id, persona_b_id, engine_name, engine_version,
                                     status, attempt, run_date, started_at, talk_days, turns_per_day)
  select pg_temp.u(p_x), pg_temp.u(p_y), pa.id, pb.id, 'mock', '0.1.0', 'running', 1, p_run_date, now(), 3, 6
  from public.agent_personas pa, public.agent_personas pb
  where pa.user_id = pg_temp.u(p_x) and pa.is_active and pb.user_id = pg_temp.u(p_y) and pb.is_active
  returning id;
$$;

-- ワーカーが次の晩（またはやり直し）を始めたところ
create function pg_temp.claim(p_x text, p_y text, p_run_date date) returns void language sql as $$
  update public.agent_sessions
  set status = 'running', attempt = attempt + 1, run_date = p_run_date, started_at = now()
  where id = pg_temp.sid(p_x, p_y);
$$;

-- その晩の発言（p_first_turn 番から。見える時刻は now() から p_minutes 分後）
create function pg_temp.msgs(p_first_turn integer, p_minutes integer[]) returns jsonb language sql stable as $$
  select jsonb_agg(jsonb_build_object(
           'turn', p_first_turn + o.i - 1,
           'speaker', case when (p_first_turn + o.i - 1) % 2 = 0 then 'a' else 'b' end,
           'content', '発言' || (p_first_turn + o.i - 1),
           'visible_at', now() + make_interval(mins => o.m))
         order by o.i)
  from unnest(p_minutes) with ordinality as o (m, i);
$$;

-- 時間が p_minutes 分たったことにする（その会話の時刻を前にずらす）
create function pg_temp.pass(p_x text, p_y text, p_minutes integer) returns void language sql as $$
  update public.agent_messages set visible_at = visible_at - make_interval(mins => p_minutes)
  where session_id = pg_temp.sid(p_x, p_y);
  update public.agent_judgments set visible_at = visible_at - make_interval(mins => p_minutes)
  where session_id = pg_temp.sid(p_x, p_y);
  update public.proposals
  set opens_at = opens_at - make_interval(mins => p_minutes),
      talk_ends_at = talk_ends_at - make_interval(mins => p_minutes),
      expires_at = expires_at - make_interval(mins => p_minutes)
  where session_id = pg_temp.sid(p_x, p_y);
$$;

-- 本人（ログインした利用者）として1つの値を読む
create function pg_temp.as_user(p_user text, p_sql text) returns text language plpgsql as $$
declare
  v text;
begin
  perform set_config('request.jwt.claims',
                     json_build_object('sub', pg_temp.u(p_user), 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  execute p_sql into v;
  execute 'reset role';
  return v;
end;
$$;

-- 返事（API が本人を確かめてから呼ぶ）。状態と、本マッチングになったか
create function pg_temp.respond(p_x text, p_y text, p_user text, p_accept boolean) returns text language sql as $$
  select r.status::text || '/' || (r.match_id is not null)::text
  from public.respond_to_proposal(pg_temp.pid(p_x, p_y, p_user), pg_temp.u(p_user), p_accept, 4::smallint) r;
$$;

-- いいねしたときの例外の hint
create function pg_temp.like_hint(p_x text, p_y text, p_user text) returns text language plpgsql as $$
declare
  v_hint text;
begin
  perform 1 from public.respond_to_proposal(pg_temp.pid(p_x, p_y, p_user), pg_temp.u(p_user), true, 4::smallint);
  return 'no error';
exception when others then
  get stacked diagnostics v_hint = pg_exception_hint;
  return v_hint;
end;
$$;

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                        raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000', pg_temp.u(k), 'authenticated', 'authenticated',
       'talk-' || k || '@example.com', '', now(), '{"provider":"email","providers":["email"]}', '{}', now(), now()
from unnest(array['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j']) as k;

update public.profiles p
set display_name = v.name, gender = v.gender::public.gender, seeking_gender = v.seeking::public.gender,
    birth_date = '1995-04-01', prefecture = '13', status = 'active', consented_at = now(),
    terms_version = '2026-11-23', questionnaire_completed_at = now(), age_verified_at = now(),
    last_active_at = now()
from (values
  ('a', 'ひより', 'female', 'male'), ('b', 'みなと', 'male', 'female'), ('c', 'そら', 'male', 'female'),
  ('d', 'あおい', 'female', 'male'), ('e', 'ゆい', 'female', 'male'), ('f', 'はると', 'male', 'female'),
  ('g', 'さき', 'female', 'male'), ('h', 'いつき', 'male', 'female'), ('i', 'めい', 'female', 'male'),
  ('j', 'れん', 'male', 'female')
) as v (k, name, gender, seeking)
where p.user_id = pg_temp.u(v.k);

select public.create_persona_version(pg_temp.u(k), '人物像', '{}', '{}', 'template', '0.1.0')
from unnest(array['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j']) as k;

-- -----------------------------------------------------------------------------
-- 1. 会話の長さ・時刻の決まり・自動のAIマッチングの停止
-- -----------------------------------------------------------------------------
select is(
  (select row(talk_days, turns_per_day, daily_sessions, max_turns)::text from public.plan_limits where plan = 'free'),
  '(3,6,2,12)',
  '無料のプランは3晩・1晩6発言、毎晩の自動のAIマッチングは2人。サンプル会話の長さ（12発言）は変えない'
);
select is(
  (select value from public.service_settings where key = 'talk_schedule'),
  '{"quiet_start_hour": 1, "quiet_end_hour": 6, "evening_start_hour": 19, "evening_share": 0.67,
    "min_gap_minutes": 10, "likes_open_day": 2}'::jsonb,
  '発言を見せる時刻の決まり（深夜1〜6時は見せない・3分の2を19時〜翌1時に・10分あける・いいねは2晩目から）は運営の設定'
);
select is(private.jst_at('2099-12-07', 6), '2099-12-07 06:00:00+09'::timestamptz, 'jst_at は日本時間のその日の時刻');
select is(private.talk_setting('likes_open_day', 9), 2::numeric, '時刻の決まりは運営の設定から読む');
select is(private.talk_setting('no_such_key', 9), 9::numeric, '設定にない値は既定値');
select is(
  private.sum_token_usage(
    '{"total_tokens": 10, "by_model": {"x": {"input_tokens": 1}}, "engine": "mock"}',
    '{"total_tokens": 5, "by_model": {"x": {"input_tokens": 2}, "y": {"input_tokens": 3}}, "engine": "simple"}'),
  '{"total_tokens": 15, "by_model": {"x": {"input_tokens": 3}, "y": {"input_tokens": 3}}, "engine": "mock"}'::jsonb,
  '使ったトークンは、数を足し、内訳は同じ名前どうしを足す（数でない値は先にあったものを残す）'
);

select is(
  pg_temp.as_user('f', $$
    with changed as (
      update public.profiles set auto_matching = false where user_id = (select auth.uid()) returning 1
    )
    select count(*)::text from changed $$),
  '1',
  '本人は、毎晩の自動のAIマッチングを自分で止められる'
);
select is(
  (select auto_matching from public.list_matching_candidates() where user_id = pg_temp.u('f')),
  false,
  '止めた人も日次バッチの対象者には出し、列で返す（さがすの組み合わせには使う。毎晩の自動の組み合わせからはワーカーが外す）'
);
select is(
  (select auto_matching from public.list_matching_candidates() where user_id = pg_temp.u('b')),
  true,
  '止めていない人は auto_matching = true'
);

select is(
  (select bool_or(has_function_privilege(r.rolname, p.oid, 'execute'))
   from pg_proc p
   join pg_namespace n on n.oid = p.pronamespace
   cross join (values ('anon'), ('authenticated')) as r (rolname)
   where n.nspname = 'public'
     and p.proname in ('save_talk_day', 'release_talk', 'end_talk', 'reset_stale_sessions', 'list_talks_to_continue',
                       'claim_talk_notifications', 'release_talk_notification', 'claim_talk_progress_pushes',
                       'release_talk_progress_push')),
  false,
  '数晩の会話の関数は、ワーカー（service role）だけが使える'
);

-- -----------------------------------------------------------------------------
-- 2. 1晩目：発言を見える時刻とともに残し、2人に AIマッチング（提案）を作る
-- -----------------------------------------------------------------------------
select pg_temp.start_talk('a', 'b', '2099-12-06');
select is(
  public.save_talk_day(
    pg_temp.sid('a', 'b'), 1, pg_temp.msgs(0, array[-180, -120, 60, 120, 180, 240]), '{"total_tokens": 100}', 72,
    '[{"speaker": "b", "category": "solicitation_sign", "excerpt": "  副業の勉強会を主宰しています  "},
      {"speaker": "x", "category": "solicitation_sign", "excerpt": "話し手が分からない"},
      {"speaker": "a", "category": "unknown", "excerpt": "種類が分からない"},
      {"speaker": "a", "category": "solicitation_sign", "excerpt": "   "}]'),
  '{"saved": true, "status": "talking"}'::jsonb,
  '1晩目の発言を残すと、会話は途中（talking）になる'
);
select is(
  (select row(status, days_done, last_talk_on, talk_started_on, proposal_ttl_hours, attempt, ended_reason,
              finished_at)::text
   from public.agent_sessions where id = pg_temp.sid('a', 'b')),
  '(talking,1,2099-12-06,2099-12-06,72,0,,)',
  '何晩目まで話したか・最初と最後の晩の日・返事を待つ時間を残す'
);
select is(
  (select array_agg(day::int order by turn) from public.agent_messages where session_id = pg_temp.sid('a', 'b')),
  array[1, 1, 1, 1, 1, 1],
  '発言に何晩目かを残す'
);
select is(
  (select count(*) from public.proposals
   where session_id = pg_temp.sid('a', 'b') and status = 'pending'
     and opens_at = now() - interval '180 minutes'
     and likes_from = '2099-12-07 06:00:00+09'
     and expires_at = '2099-12-12 01:00:00+09'
     and compatibility is null and talk_ends_at is null),
  2::bigint,
  '1晩目に2人に AIマッチングを作る（最初の発言が見える時刻から見せ、いいねは2晩目の6時から、期限は最後の晩の終わりから72時間の見込み）'
);
select is(
  (select array_agg(flagged_user_id::text || '/' || speaker::text || '/' || category::text || '/' || excerpt)
   from public.conversation_flags where session_id = pg_temp.sid('a', 'b')),
  array[pg_temp.u('b')::text || '/b/solicitation_sign/副業の勉強会を主宰しています'],
  'その晩の確かめで見つかった、知らせるだけの内容（勧誘の前ぶれ）は、発言した側の本人に結び付けて運営に知らせる'
  || '（形の合わないものは捨てる）'
);
select is(public.tokens_used_on('2099-12-06'), 100::bigint, '数晩の会話のトークンは、発言を作った晩の日に数える');

-- 10分ごとのジョブ：最初の発言が見えたら、2人に AIマッチングの始まりを知らせる
select is(
  (select array_agg(kind || '/' || recipient_name || '/' || counterpart_name || '/' || email || '/'
                    || email_enabled::text || '/' || cardinality(push_tokens)::text
                    order by recipient_id)
   from public.claim_talk_notifications(200, true)),
  array['start/ひより/みなと/talk-a@example.com/true/0', 'start/みなと/ひより/talk-b@example.com/true/0'],
  '最初の発言が見えたら、2人に AIマッチングの始まりを知らせる（メールとプッシュ通知）'
);
select is((select count(*) from public.claim_talk_notifications(200, true)), 0::bigint,
  '一度知らせたら、次の実行では取り出さない');
select public.release_talk_notification(
  pg_temp.pid('a', 'b', 'a'), 'start',
  (select opened_notified_at from public.proposals where id = pg_temp.pid('a', 'b', 'a')));
select is(
  (select array_agg(kind || '/' || recipient_name) from public.claim_talk_notifications(200, true)),
  array['start/ひより'],
  '届けられなかった知らせは、記録を戻すと次の実行でもう一度知らせる'
);

-- -----------------------------------------------------------------------------
-- 3. 本人に見える範囲：見える時刻を過ぎた発言だけ。いいねは2晩目の6時から
-- -----------------------------------------------------------------------------
select is(
  pg_temp.as_user('a', $$ select array_agg(turn order by turn)::text from public.agent_messages $$),
  '{0,1}',
  '本人は、見える時刻を過ぎた発言だけを読める'
);
select is(
  pg_temp.as_user('a', $$
    select row(talk_status, talk_day, talk_days, likes_from = '2099-12-07 06:00:00+09', talk_ends_at is null,
               compatibility is null, my_reasons is null, created_at = now() - interval '180 minutes')::text
    from public.list_my_proposals() $$),
  '(talking,1,3,t,t,t,t,t)',
  '一覧には、会話の途中（何晩目まで見えたか・何晩話すか）と、いいねを受け付け始める時刻を出す。AIの感想と相性の目安はまだ出さない'
);
select is(
  pg_temp.as_user('a', format($$ select row(my_side, talk_days)::text from public.get_proposal_counterpart(%L) $$,
                              pg_temp.pid('a', 'b', 'a'))),
  '(a,3)',
  'お相手の画面に、何晩話すかを返す（本人は会話の行の talk_days を読めないため）'
);
select is(
  pg_temp.as_user('a', format($$
    select row(l.talk_next_at = c.talk_next_at, l.talk_next_at > now())::text
    from public.list_my_proposals() l, public.get_proposal_counterpart(%L) c $$,
    pg_temp.pid('a', 'b', 'a'))),
  '(t,t)',
  '次の発言が見える時刻を、一覧とお相手の画面で返す（設計判断 242）'
);
select is(
  pg_temp.as_user('a', $$ select talk_next_at::text from public.list_my_proposals() $$),
  (select min(visible_at)::text from public.agent_messages
   where session_id = pg_temp.sid('a', 'b') and turn = 2),
  '返すのは、まだ見えていない発言のうち、いちばん早いものの時刻だけ'
);
select is(
  pg_temp.as_user('a', $$ select count(*)::text from public.agent_sessions where persona_a_id is not null $$),
  '1',
  '本人は、自分の会話の人物像などの列は読める（自分側の判定のポリシーと本人らしさの評価に使う）'
);
select throws_ok(
  $$ select pg_temp.as_user('a', 'select ended_reason from public.agent_sessions limit 1') $$,
  '42501', null,
  '本人は、会話を終えた理由（ブロックなど）・失敗の内容・使ったトークンは読めない'
);
select throws_ok(
  $$ select * from public.respond_to_proposal(pg_temp.pid('a', 'b', 'a'), pg_temp.u('a'), true, 4::smallint) $$,
  '55000', 'likes are not open yet',
  'いいねは2晩目の6時から（それより前は受け付けない）'
);
select is(pg_temp.like_hint('a', 'b', 'a'), 'likes_not_open',
  '画面が見分けられるよう、いいねの前の例外には hint に likes_not_open を付ける');

-- -----------------------------------------------------------------------------
-- 4. 最初の発言が見えるまでは、本人も AIマッチングがあることを知らない
-- -----------------------------------------------------------------------------
select pg_temp.start_talk('a', 'c', '2099-12-06');
select public.save_talk_day(pg_temp.sid('a', 'c'), 1, pg_temp.msgs(0, array[60, 120, 180, 240, 300, 360]),
                            '{"total_tokens": 50}', 72);
select is(
  pg_temp.as_user('a', format($$ select count(*)::text from public.proposals where session_id = %L $$,
                              pg_temp.sid('a', 'c'))),
  '0',
  'まだ見えていない AIマッチングの提案は、本人も読めない'
);
select is(
  pg_temp.as_user('a', format($$ select count(*)::text from public.agent_messages where session_id = %L $$,
                              pg_temp.sid('a', 'c'))),
  '0',
  'まだ見えていない発言も読めない'
);
select is(pg_temp.as_user('a', $$ select count(*)::text from public.list_my_proposals() $$), '1', '一覧にも出さない');
select is(
  pg_temp.as_user('a', format($$ select count(*)::text from public.get_proposal_counterpart(%L) $$,
                              pg_temp.pid('a', 'c', 'a'))),
  '0',
  'お相手の情報も返さない'
);
select is(pg_temp.as_user('a', $$ select public.my_conversation_count()::text $$), '1',
  'ホームの「AIが話したお相手」の数にも、見えてから数える');
select throws_ok(
  $$ select * from public.respond_to_proposal(pg_temp.pid('a', 'c', 'a'), pg_temp.u('a'), false, 4::smallint) $$,
  'P0002', 'proposal not found',
  'まだ見えていない AIマッチングには返事できない'
);
select is(
  (select count(*) from public.claim_talk_notifications(200, true)
   where proposal_id in (pg_temp.pid('a', 'c', 'a'), pg_temp.pid('a', 'c', 'c'))),
  0::bigint,
  'まだ見えていない AIマッチングは知らせない'
);

-- -----------------------------------------------------------------------------
-- 5. 続きの晩：前の晩までに発言を残した会話を、1晩目と同じ人物像で続ける
-- -----------------------------------------------------------------------------
select is(
  (select count(*) from public.list_talks_to_continue('2099-12-06')),
  0::bigint,
  'その晩に発言を残した会話は、同じ晩にはもう続けない'
);
select set_eq(
  $$ select t.session_id, t.days_done::int, t.talk_days::int, t.turns_per_day::int,
            (t.a ->> 'persona_id')::uuid = s.persona_a_id as same_persona,
            (t.b ->> 'user_id')::uuid = s.user_b as same_user
     from public.list_talks_to_continue('2099-12-07') t
     join public.agent_sessions s on s.id = t.session_id $$,
  $$ values (pg_temp.sid('a', 'b'), 1, 3, 6, true, true), (pg_temp.sid('a', 'c'), 1, 3, 6, true, true) $$,
  '次の晩は、途中の会話を、話す人の情報（1晩目と同じ人物像）とともに返す'
);

-- 予定より1晩遅れて2晩目を話す
select pg_temp.claim('a', 'b', '2099-12-08');
select throws_ok(
  $$ select public.save_talk_day(pg_temp.sid('a', 'b'), 2, pg_temp.msgs(5, array[300, 310, 320, 330, 340, 350]),
                                 '{}', 72) $$,
  '22023', 'messages must follow the previous nights',
  '前の晩と同じ番の発言は残さない'
);
select throws_ok(
  $$ select public.save_talk_day(pg_temp.sid('a', 'b'), 2, pg_temp.msgs(6, array[200, 310, 320, 330, 340, 350]),
                                 '{}', 72) $$,
  '22023', 'messages must follow the previous nights',
  '前の晩の発言より前に見せる発言は残さない'
);
select throws_ok(
  $$ select public.save_talk_day(pg_temp.sid('a', 'b'), 2, pg_temp.msgs(6, array[300, 290, 320, 330, 340, 350]),
                                 '{}', 72) $$,
  '22023', 'visible_at must follow the turn order',
  '発言の順に見える時刻が進まない発言は残さない'
);
select throws_ok(
  $$ select public.save_talk_day(pg_temp.sid('a', 'b'), 2, '[]', '{}', 72) $$,
  '22023', 'messages must be a non-empty array',
  '空の発言は残さない'
);
select is(
  public.save_talk_day(pg_temp.sid('a', 'b'), 3, pg_temp.msgs(6, array[300, 310, 320, 330, 340, 350]),
                       '{"total_tokens": 7}', 72),
  '{"saved": false, "status": "running"}'::jsonb,
  '別の晩の発言（何晩目かが合わない）は残さず、使ったトークンだけ数える'
);
select is(
  public.save_talk_day(pg_temp.sid('a', 'b'), 2, pg_temp.msgs(6, array[300, 310, 320, 330, 340, 350]),
                       '{"total_tokens": 200}', 72),
  '{"saved": true, "status": "talking"}'::jsonb,
  '2晩目の発言を残す'
);
select is(
  (select row(status, days_done, last_talk_on, talk_started_on, (token_usage ->> 'total_tokens')::int)::text
   from public.agent_sessions where id = pg_temp.sid('a', 'b')),
  '(talking,2,2099-12-08,2099-12-06,307)',
  '最後の晩の日を進め、最初の晩の日は残す。使ったトークンは足していく'
);
select is(
  (select count(*) from public.proposals
   where session_id = pg_temp.sid('a', 'b') and expires_at = '2099-12-13 01:00:00+09'),
  2::bigint,
  '晩が遅れたときは、期限の見込みを延ばす'
);
select is(public.tokens_used_on('2099-12-08'), 207::bigint, '残さなかった晩のトークンも、その晩の日に数える');
select is(public.tokens_used_on('2099-12-06'), 150::bigint, '前の晩のトークンは前の晩の日に数える');

-- -----------------------------------------------------------------------------
-- 6. 最後の晩：2人の AI の判定（AIの感想）を、会話の終わり（最後の発言が見える時刻）から見せる
-- -----------------------------------------------------------------------------
select pg_temp.claim('a', 'b', '2099-12-09');
select is(
  public.save_talk_day(
    pg_temp.sid('a', 'b'), 3, pg_temp.msgs(12, array[620, 640, 660, 680, 700, 720]), '{"total_tokens": 300}', 72,
    '[]',
    '[{"side": "a", "decision": "ok", "score": 0.8, "reasons": ["話が広がった"],
       "concerns": [{"category": "solicitation_sign", "excerpt": "投資の勉強会を開いている"}]},
      {"side": "b", "decision": "ng", "score": 0.6, "reasons": ["趣味が違う"]}]'),
  '{"saved": true, "status": "done"}'::jsonb,
  '最後の晩の発言を残すと、会話は話し終えた（done）になる'
);
select is(
  (select row(status, days_done, ended_reason, finished_at is not null)::text
   from public.agent_sessions where id = pg_temp.sid('a', 'b')),
  '(done,3,completed,t)',
  '話し終えた理由は completed'
);
select is(
  (select count(*) from public.agent_judgments
   where session_id = pg_temp.sid('a', 'b') and visible_at = now() + interval '720 minutes'),
  2::bigint,
  '判定は、最後の発言が見える時刻から見せる'
);
select is(
  (select count(*) from public.proposals
   where session_id = pg_temp.sid('a', 'b')
     and talk_ends_at = now() + interval '720 minutes' and compatibility = 0.700
     and expires_at = now() + interval '720 minutes' + interval '72 hours'),
  2::bigint,
  '会話が終わる時刻と相性の目安を残し、返事の期限を会話の終わりから72時間にする'
);
select is(
  (select count(*) from public.conversation_flags
   where session_id = pg_temp.sid('a', 'b') and flagged_user_id = pg_temp.u('b')
     and category = 'solicitation_sign'),
  2::bigint,
  '判定の AI が見つけた、知らせるだけの内容も、発言した側（判定した側の相手）に結び付けて知らせる'
);
select is(
  pg_temp.as_user('a', $$
    select row(talk_status, compatibility is null, my_reasons is null, talk_ends_at is null, talk_day)::text
    from public.list_my_proposals() $$),
  '(talking,t,t,t,1)',
  '最後の発言が見えるまでは会話の途中として扱い、AIの感想と相性の目安は出さない'
);
select is(pg_temp.as_user('a', $$ select count(*)::text from public.agent_judgments $$), '0',
  '判定もまだ読めない');
select is(
  (select count(*) from public.claim_talk_notifications(200, true)
   where proposal_id in (pg_temp.pid('a', 'b', 'a'), pg_temp.pid('a', 'b', 'b'))),
  0::bigint,
  '会話が終わるまでは、終わりを知らせない'
);

-- 13時間たって、最後の発言まで見えた
select pg_temp.pass('a', 'b', 780);
select is(
  pg_temp.as_user('a', $$
    select row(talk_status, compatibility, talk_ends_at = now() - interval '60 minutes', talk_day)::text
    from public.list_my_proposals() $$),
  '(ended,0.700,t,3)',
  '会話が終わったら、相性の目安と会話が終わった時刻を出す'
);
select is(pg_temp.as_user('a', $$ select (talk_next_at is null)::text from public.list_my_proposals() $$), 'true',
  '会話が終わったら、次の発言の時刻はない');
select is(
  pg_temp.as_user('a', $$ select my_reasons::text from public.list_my_proposals() $$),
  '["話が広がった"]',
  'AIの感想として、自分側の判定の理由を出す'
);
select is(
  pg_temp.as_user('a', $$ select string_agg(side::text, ',') from public.agent_judgments $$),
  'a',
  '会話が終わったら、自分側の判定だけを読める'
);
select is(
  (select array_agg(kind || '/' || recipient_name order by recipient_id)
   from public.claim_talk_notifications(200, true)
   where proposal_id in (pg_temp.pid('a', 'b', 'a'), pg_temp.pid('a', 'b', 'b'))),
  array['end/ひより', 'end/みなと'],
  '会話が終わったら、2人に知らせる'
);

-- -----------------------------------------------------------------------------
-- 7. いいねと本マッチング：2人ともいいねしたら本マッチングにし、AI どうしの会話を止める
-- -----------------------------------------------------------------------------
update public.proposals set likes_from = now() - interval '1 hour' where session_id = pg_temp.sid('a', 'b');
select is(pg_temp.respond('a', 'b', 'a', true), 'accepted/false', 'いいねを受け付け始めたら、いいねできる');
select is(pg_temp.respond('a', 'b', 'b', true), 'accepted/true', '2人ともいいねしたら本マッチング');
select is(
  (select ended_reason from public.agent_sessions where id = pg_temp.sid('a', 'b')),
  'completed',
  '話し終えた後の本マッチングでは、会話を終えた理由は変えない'
);

-- 会話の途中の本マッチング（発言は [-120, -60, 0, 60, 120, 180] 分。0 分の発言までが見えている）
select pg_temp.pass('a', 'c', 180);
update public.proposals set likes_from = now() - interval '1 hour' where session_id = pg_temp.sid('a', 'c');
select is(pg_temp.as_user('a', $$ select public.my_conversation_count()::text $$), '2',
  '見えたら、AIが話したお相手の数に入る（会話の途中を含む）');
select is(pg_temp.respond('a', 'c', 'a', true), 'accepted/false', '会話の途中でも、いいねを受け付け始めたらいいねできる');
select is(pg_temp.respond('a', 'c', 'c', true), 'accepted/true', '会話の途中でも、2人ともいいねしたら本マッチング');
select is(
  (select row(status, ended_reason, finished_at is not null)::text
   from public.agent_sessions where id = pg_temp.sid('a', 'c')),
  '(done,matched,t)',
  '本マッチングになったら、AI どうしの会話を止める'
);
select is(
  (select array_agg(turn order by turn) from public.agent_messages where session_id = pg_temp.sid('a', 'c')),
  array[0, 1, 2],
  'まだ見えていない発言は消す（止めたあとに続きが見えないように）'
);
select is(
  (select count(*) from public.proposals
   where session_id = pg_temp.sid('a', 'c') and talk_ends_at = now() and status = 'accepted'),
  2::bigint,
  '最後に見えた発言の時刻を、会話の終わりにする'
);
select is(
  public.save_talk_day(pg_temp.sid('a', 'c'), 2, pg_temp.msgs(6, array[400, 410, 420, 430, 440, 450]),
                       '{"total_tokens": 5}', 72),
  '{"saved": false, "status": "done"}'::jsonb,
  '止めた会話の続きは残さない（その晩に作っていた発言のトークンだけ数える）'
);

-- -----------------------------------------------------------------------------
-- 8. 会話の途中は期限切れにしない。見送りはいつでもでき、見送っても会話は続ける
-- -----------------------------------------------------------------------------
select pg_temp.start_talk('d', 'b', '2099-12-06');
select public.save_talk_day(pg_temp.sid('d', 'b'), 1, pg_temp.msgs(0, array[-120, -60, 30, 60, 90, 120]), '{}', 72);
update public.proposals set expires_at = now() - interval '1 minute' where session_id = pg_temp.sid('d', 'b');
select public.expire_proposals();
select is(
  (select count(*) from public.proposals where session_id = pg_temp.sid('d', 'b') and status = 'pending'),
  2::bigint,
  '会話の途中の提案は、期限の見込みを過ぎていても期限切れにしない（会話が終わってから返事を待つ）'
);
select is(pg_temp.respond('d', 'b', 'b', false), 'declined/false',
  '見送りは、いいねを受け付け始める前でも、期限の見込みを過ぎていてもできる');
select is(
  (select status::text from public.agent_sessions where id = pg_temp.sid('d', 'b')),
  'talking',
  '見送っても会話は続ける（見送ったことがお相手に分からないように）'
);

-- -----------------------------------------------------------------------------
-- 9. ブロック：その2人の会話を止め、返事を待っている提案を期限切れにする（block_user と同じ）
-- -----------------------------------------------------------------------------
insert into public.blocks (blocker_id, blocked_id) values (pg_temp.u('d'), pg_temp.u('b'));
select is(
  (select row(status, ended_reason)::text from public.agent_sessions where id = pg_temp.sid('d', 'b')),
  '(done,blocked)',
  'ブロックしたら、AI どうしの会話を止める'
);
select is(
  (select array_agg(turn order by turn) from public.agent_messages where session_id = pg_temp.sid('d', 'b')),
  array[0, 1],
  'まだ見えていない発言は消す'
);
select set_eq(
  $$ select user_id, status::text as status, talk_ends_at = now() - interval '60 minutes' as ended_then
     from public.proposals where session_id = pg_temp.sid('d', 'b') $$,
  $$ values (pg_temp.u('d'), 'expired', true), (pg_temp.u('b'), 'declined', true) $$,
  '返事を待っている提案は期限切れにし、見送った提案はそのまま'
);

-- まだ何も見えていない会話のブロック
select pg_temp.start_talk('e', 'b', '2099-12-06');
select public.save_talk_day(pg_temp.sid('e', 'b'), 1, pg_temp.msgs(0, array[60, 120, 180, 240, 300, 360]), '{}', 72);
insert into public.blocks (blocker_id, blocked_id) values (pg_temp.u('b'), pg_temp.u('e'));
select is(
  (select row(s.status, s.ended_reason,
              (select count(*) from public.proposals p where p.session_id = s.id),
              (select count(*) from public.agent_messages m where m.session_id = s.id))::text
   from public.agent_sessions s where s.id = pg_temp.sid('e', 'b')),
  '(done,blocked,0,0)',
  'まだ何も見えていない会話は、提案ごと取り消す（2人ともこの AIマッチングを知らない）'
);

-- 1晩目を残す前にブロックされていた組（日次バッチが組を作った後に、2人がブロックの関係になった）
insert into public.blocks (blocker_id, blocked_id) values (pg_temp.u('f'), pg_temp.u('g'));
select pg_temp.start_talk('g', 'f', '2099-12-06');
select is(
  public.save_talk_day(pg_temp.sid('g', 'f'), 1, pg_temp.msgs(0, array[60, 120, 180, 240, 300, 360]),
                       '{"total_tokens": 3}', 72),
  '{"saved": false, "status": "done"}'::jsonb,
  'ブロックの関係の組には、AIマッチングを作らない'
);
select is(
  (select row(s.ended_reason, (select count(*) from public.proposals p where p.session_id = s.id))::text
   from public.agent_sessions s where s.id = pg_temp.sid('g', 'f')),
  '(blocked,0)',
  '会話はブロックとして終える'
);

-- -----------------------------------------------------------------------------
-- 10. 利用停止・退会：その人の会話を止め、返事を待っている提案を期限切れにする
-- -----------------------------------------------------------------------------
select pg_temp.start_talk('d', 'c', '2099-12-06');
select public.save_talk_day(pg_temp.sid('d', 'c'), 1, pg_temp.msgs(0, array[-60, 60, 120, 180, 240, 300]), '{}', 72);
update public.profiles set status = 'banned' where user_id = pg_temp.u('c');
select is(
  (select row(s.status, s.ended_reason, (select count(*) from public.agent_messages m where m.session_id = s.id))::text
   from public.agent_sessions s where s.id = pg_temp.sid('d', 'c')),
  '(done,unavailable,1)',
  '利用停止になったら、その人の会話を止め、まだ見えていない発言は消す'
);
select is(
  (select array_agg(distinct status::text) from public.proposals where session_id = pg_temp.sid('d', 'c')),
  array['expired'],
  '返事を待っている提案は期限切れにする'
);

-- -----------------------------------------------------------------------------
-- 11. 発言を作れなかったとき：1晩目はやり直すかあきらめる。2晩目からは次の実行で続けるか、見えている所までで終える
-- -----------------------------------------------------------------------------
select pg_temp.start_talk('e', 'f', '2099-12-06');
select is(public.release_talk(pg_temp.sid('e', 'f'), 'timeout', '{"total_tokens": 9}'), 'queued',
  '1晩目を作れなかった会話は、次の実行でやり直す');
select is(
  (select row(status, error, attempt, (token_usage ->> 'total_tokens')::int)::text
   from public.agent_sessions where id = pg_temp.sid('e', 'f')),
  '(queued,timeout,1,9)',
  '失敗の内容と使ったトークンを残す（試した回数はそのまま）'
);
select pg_temp.claim('e', 'f', '2099-12-06');
select is(public.release_talk(pg_temp.sid('e', 'f'), 'api down', '{}', false, 1), 'queued',
  'Claude API が使えなかったときは、試した回数を数えない');
select is((select attempt from public.agent_sessions where id = pg_temp.sid('e', 'f')), 1, '試した回数を戻す');
select pg_temp.claim('e', 'f', '2099-12-06');
select is(public.release_talk(pg_temp.sid('e', 'f'), 'broken', '{}', true), 'failed',
  'あきらめたら failed（本人には知らせない）');
select is(public.release_talk(pg_temp.sid('e', 'f'), 'late', '{"total_tokens": 4}'), 'failed',
  '動いていない会話は戻さず、使ったトークンだけ数える');
select is(
  (select array_agg(outcome || ':' || coalesce(token_usage ->> 'total_tokens', '0') order by id)
   from private.talk_usage where session_id = pg_temp.sid('e', 'f')),
  array['retry:9', 'retry:0', 'failed:0', 'retry:4'],
  '晩ごとの記録に、やり直し・あきらめたことと使ったトークンを残す'
);

select pg_temp.start_talk('e', 'h', '2099-12-06');
select public.save_talk_day(pg_temp.sid('e', 'h'), 1, pg_temp.msgs(0, array[-200, -100, 100, 200, 300, 400]),
                            '{}', 72);
update public.profiles set reverification_requested_at = now() where user_id = pg_temp.u('h');
select is(
  (select row(a is not null, b is null)::text from public.list_talks_to_continue('2099-12-07')
   where session_id = pg_temp.sid('e', 'h')),
  '(t,t)',
  'いま話を続けられない人（本人確認のやり直し中など）は null（ワーカーが会話を終える）'
);
update public.profiles set reverification_requested_at = null where user_id = pg_temp.u('h');
select pg_temp.claim('e', 'h', '2099-12-07');
select is(public.release_talk(pg_temp.sid('e', 'h'), 'timeout'), 'talking', '2晩目からは、次の実行で続きを作る');
select is((select days_done from public.agent_sessions where id = pg_temp.sid('e', 'h')), 1::smallint,
  '残した晩の数は変えない');
select pg_temp.claim('e', 'h', '2099-12-07');
select is(public.release_talk(pg_temp.sid('e', 'h'), 'broken', '{}', true), 'done',
  'あきらめたら、見えている所までで会話を終える');
select is(
  (select row(s.ended_reason, (select count(*) from public.agent_messages m where m.session_id = s.id))::text
   from public.agent_sessions s where s.id = pg_temp.sid('e', 'h')),
  '(failed,2)',
  'まだ見えていない発言は消す'
);
select is(
  (select count(*) from public.proposals
   where session_id = pg_temp.sid('e', 'h') and status = 'pending'
     and talk_ends_at = now() - interval '100 minutes'
     and expires_at = now() - interval '100 minutes' + interval '72 hours'),
  2::bigint,
  '返事を待っている提案は、会話の終わりから72時間待つ'
);
update public.profiles set email_notifications = false where user_id = pg_temp.u('h');
select is(
  (select array_agg(kind || '/' || recipient_name order by kind, recipient_id)
   from public.claim_talk_notifications(200, true)
   where proposal_id in (pg_temp.pid('e', 'h', 'e'), pg_temp.pid('e', 'h', 'h'))),
  array['end/ゆい'],
  '会話がもう終わっていたら、始まりは知らせず終わりだけを知らせる。メールもプッシュ通知も届かない人には知らせない'
);
update public.profiles set email_notifications = true where user_id = pg_temp.u('h');

-- -----------------------------------------------------------------------------
-- 12. 前回のバッチが途中で止まり running のまま残った会話を戻す
-- -----------------------------------------------------------------------------
select pg_temp.start_talk('a', 'f', '2099-12-06');
select pg_temp.start_talk('d', 'f', '2099-12-06');
select public.save_talk_day(pg_temp.sid('d', 'f'), 1, pg_temp.msgs(0, array[-100, -50, 50, 100, 150, 200]), '{}', 72);
select pg_temp.claim('d', 'f', '2099-12-07');
update public.agent_sessions set started_at = now() - interval '3 hours'
where id in (pg_temp.sid('a', 'f'), pg_temp.sid('d', 'f'));
select is(public.reset_stale_sessions(now() - interval '1 hour', 3), 2, '止まったままの会話を戻した数を返す');
select set_eq(
  $$ select id, status::text, error from public.agent_sessions
     where id in (pg_temp.sid('a', 'f'), pg_temp.sid('d', 'f')) $$,
  $$ values (pg_temp.sid('a', 'f'), 'queued', 'stale'), (pg_temp.sid('d', 'f'), 'talking', 'stale') $$,
  '1晩目はやり直し（queued）、2晩目からは次の実行で続ける（talking）'
);
select pg_temp.claim('a', 'f', '2099-12-06');
select pg_temp.claim('d', 'f', '2099-12-07');
update public.agent_sessions set started_at = now() - interval '3 hours'
where id in (pg_temp.sid('a', 'f'), pg_temp.sid('d', 'f'));
select is(public.reset_stale_sessions(now() - interval '1 hour', 2), 2, '試した回数が上限に達した会話も戻す');
select set_eq(
  $$ select id, status::text, ended_reason from public.agent_sessions
     where id in (pg_temp.sid('a', 'f'), pg_temp.sid('d', 'f')) $$,
  $$ values (pg_temp.sid('a', 'f'), 'failed', null::text), (pg_temp.sid('d', 'f'), 'done', 'failed') $$,
  '試した回数が上限に達したら、1晩目はあきらめ（failed）、2晩目からは見えている所までで会話を終える'
);
select is(public.reset_stale_sessions(now() - interval '1 hour', 2), 0, '止まっていない会話は戻さない');

-- -----------------------------------------------------------------------------
-- 13. ワーカーが会話を終える（話す人がいま話を続けられないと分かったとき）
-- -----------------------------------------------------------------------------
select throws_ok(
  $$ select public.end_talk(pg_temp.sid('a', 'b'), 'matched') $$,
  '22023', 'reason must be unavailable or failed',
  'ワーカーが使える理由は unavailable と failed だけ'
);
select pg_temp.start_talk('d', 'h', '2099-12-06');
select public.save_talk_day(pg_temp.sid('d', 'h'), 1, pg_temp.msgs(0, array[-30, 30, 60, 90, 120, 150]), '{}', 72);
select is(public.end_talk(pg_temp.sid('d', 'h'), 'unavailable'), true, '途中の会話を終える');
select is(
  (select row(s.status, s.ended_reason,
              (select array_agg(distinct p.status::text) from public.proposals p where p.session_id = s.id))::text
   from public.agent_sessions s where s.id = pg_temp.sid('d', 'h')),
  '(done,unavailable,{expired})',
  '話を続けられない人がいるときは、返事を待っている提案を期限切れにする'
);
select is(public.end_talk(pg_temp.sid('d', 'h'), 'unavailable'), false, '終えた会話は二度終えない');

-- -----------------------------------------------------------------------------
-- 14. 会話の途中のプッシュ通知（1人1日1通まで。19時より後に、途中の会話で新しい発言が見えた人に）
--   いまの時刻によらず確かめられるよう、このトランザクションの中だけ「その日」を0時からにし、夜も0時からにする
-- -----------------------------------------------------------------------------
update public.service_settings
set value = value || '{"quiet_end_hour": 0, "evening_start_hour": 0}'::jsonb
where key = 'talk_schedule';
select pg_temp.start_talk('g', 'h', '2099-12-06');
select public.save_talk_day(pg_temp.sid('g', 'h'), 1,
                            pg_temp.msgs(0, array[-2880, -2870, -2860, -2850, -2840, 0]), '{}', 72);
insert into public.push_tokens (token, user_id, platform) values
  ('ExponentPushToken[talk-g]', pg_temp.u('g'), 'android'),
  ('ExponentPushToken[talk-h]', pg_temp.u('h'), 'android');

update public.proposals set opens_at = now() where session_id = pg_temp.sid('g', 'h');
select is((select count(*) from public.claim_talk_progress_pushes()), 0::bigint,
  'その日に始まった会話は、始まりの知らせがあるので途中を知らせない');
update public.proposals set opens_at = now() - interval '2 days', talk_ends_at = now() + interval '1 hour'
where session_id = pg_temp.sid('g', 'h');
select is((select count(*) from public.claim_talk_progress_pushes()), 0::bigint,
  '最後の晩の会話は、終わりの知らせがあるので途中を知らせない');
update public.proposals set talk_ends_at = null where session_id = pg_temp.sid('g', 'h');
select is(
  (select array_agg(counterpart_name || '/' || talks || '/' || array_to_string(push_tokens, ',') || '/'
                    || (proposal_id = pg_temp.pid('g', 'h', 'g') or proposal_id = pg_temp.pid('g', 'h', 'h'))::text
                    order by recipient_id)
   from public.claim_talk_progress_pushes()),
  array['いつき/1/ExponentPushToken[talk-g]/true', 'さき/1/ExponentPushToken[talk-h]/true'],
  '途中の会話で新しい発言が見えた人に、プッシュ通知で知らせる'
);
select is((select count(*) from public.claim_talk_progress_pushes()), 0::bigint, '1人1日1通まで');
select public.release_talk_progress_push(tp.user_id, tp.day, tp.pushed_at)
from private.talk_progress_pushes tp where tp.user_id = pg_temp.u('g');
select is(
  (select array_agg(recipient_id) from public.claim_talk_progress_pushes()),
  array[pg_temp.u('g')],
  '届けられなかったプッシュ通知は、記録を戻すと次の実行でもう一度知らせる'
);

-- -----------------------------------------------------------------------------
-- 15. 前の流れの会話（1回で話し終え、判定のあとに提案を作る）はこれまでどおり。トークンは二重に数えない
-- -----------------------------------------------------------------------------
select public.create_agent_sessions(jsonb_build_array(jsonb_build_object(
  'user_a', pg_temp.u('g'), 'user_b', pg_temp.u('b'), 'engine_name', 'mock', 'engine_version', '0.1.0',
  'run_date', '2099-12-20')));
update public.agent_sessions set status = 'running' where id = pg_temp.sid('g', 'b');
select is(
  (select count(*) from public.complete_agent_session(
     pg_temp.sid('g', 'b'),
     '[{"turn":0,"speaker":"a","content":"こんにちは"},{"turn":1,"speaker":"b","content":"はじめまして"}]',
     '[{"side":"a","decision":"ok","score":0.8,"reasons":["話が広がった"]},
       {"side":"b","decision":"ok","score":0.6,"reasons":["価値観が近い"]}]',
     '{"total_tokens": 1000}', true, 72)),
  2::bigint,
  '前の流れの会話は、これまでどおり話し終えたときに提案を作る'
);
select is(
  pg_temp.as_user('g', format($$
    select row(talk_status, likes_from is null, talk_day is null, talk_days is null, compatibility)::text
    from public.list_my_proposals() where proposal_id = %L $$, pg_temp.pid('g', 'b', 'g'))),
  '(legacy,t,t,t,0.700)',
  '前の流れの提案は legacy（いいねの時刻・何晩目かはない。相性の目安はすぐ出す）'
);
select is(pg_temp.respond('g', 'b', 'g', true), 'accepted/false', '前の流れの提案は、すぐいいねできる');
select is(public.end_talk(pg_temp.sid('g', 'b'), 'failed'), false, '前の流れの会話は、数晩の会話として終えない');

select pg_temp.start_talk('a', 'h', '2099-12-20');
update public.agent_sessions set token_usage = '{"total_tokens": 999}' where id = pg_temp.sid('a', 'h');
insert into private.talk_usage (session_id, day, run_date, outcome, token_usage)
values (pg_temp.sid('a', 'h'), 1, '2099-12-20', 'saved', '{"total_tokens": 5}');
select is(
  public.tokens_used_on('2099-12-20'),
  1005::bigint,
  '1日のトークンは、前の流れの会話（会話の日）と数晩の会話（晩ごとの記録）を足す。数晩の会話の合計は二重に数えない'
);

-- -----------------------------------------------------------------------------
-- 16. さがすで選んだお相手・AIとの会話は、AIマッチングが見えてから
-- -----------------------------------------------------------------------------
select pg_temp.start_talk('i', 'j', '2099-12-06');
select public.save_talk_day(pg_temp.sid('i', 'j'), 1, pg_temp.msgs(0, array[60, 120, 180, 240, 300, 360]), '{}', 72);
insert into public.picks (picker_id, target_id, status, session_id)
values (pg_temp.u('i'), pg_temp.u('j'), 'scheduled', pg_temp.sid('i', 'j'));
select is(
  pg_temp.as_user('i', $$ select row(status, proposal_id is null)::text from public.list_my_picks() $$),
  '(scheduled,t)',
  '選んだお相手との AIマッチングが見えるまでは、話す予定（scheduled）のまま'
);
select is(
  (select private.ai_chat_open_for(p) from public.proposals p where p.id = pg_temp.pid('i', 'j', 'i')),
  false,
  'まだ見えていない AIマッチングでは、お相手の AI と話せない'
);

-- 発言は [-90, -30, 30, 90, 150, 210] 分（2つめまでが見えている）
select pg_temp.pass('i', 'j', 150);
select is(
  pg_temp.as_user('i', $$ select row(status, proposal_id is not null)::text from public.list_my_picks() $$),
  '(talked,t)',
  '見えたら、話している（talked）にし、AIマッチングへのリンクを返す'
);
select is(
  (select private.ai_chat_open_for(p) from public.proposals p where p.id = pg_temp.pid('i', 'j', 'i')),
  true,
  '見えたら、会話の途中でもお相手の AI と話せる'
);
insert into public.ai_chats (proposal_id, session_id, talker_id, owner_id)
values (pg_temp.pid('i', 'j', 'i'), pg_temp.sid('i', 'j'), pg_temp.u('i'), pg_temp.u('j'));
insert into public.ai_chat_turns (chat_id, question)
select c.id, 'お休みの日は何をしていますか' from public.ai_chats c where c.proposal_id = pg_temp.pid('i', 'j', 'i');
select is(
  (select jsonb_array_length(public.ai_chat_context(t.id) -> 'ai_messages')
   from public.ai_chat_turns t
   join public.ai_chats c on c.id = t.chat_id
   where c.proposal_id = pg_temp.pid('i', 'j', 'i')),
  2,
  'AIとの会話の返事には、見える時刻を過ぎた AI どうしの発言だけを渡す（まだ読めない発言を AI が先に話さないように）'
);

-- -----------------------------------------------------------------------------
-- 17. 架空の利用者は、いいねを受け付け始めてから自動で返事をする
-- -----------------------------------------------------------------------------
insert into public.review_accounts (user_id, role) values (pg_temp.u('j'), 'counterpart');
select is(
  (select count(*) from public.list_test_agent_pending_proposals() where proposal_id = pg_temp.pid('i', 'j', 'j')),
  0::bigint,
  'いいねを受け付け始める前は、架空の利用者も返事をしない'
);
update public.proposals set likes_from = now() - interval '1 minute' where session_id = pg_temp.sid('i', 'j');
select is(
  (select count(*) from public.list_test_agent_pending_proposals() where proposal_id = pg_temp.pid('i', 'j', 'j')),
  1::bigint,
  'いいねを受け付け始めたら、架空の利用者は返事をする'
);

-- -----------------------------------------------------------------------------
-- 18. 不適切な内容が見つかった晩：発言を本人に見せずに残し、会話を終える（設計判断 101）
--   勧誘の前ぶれは知らせるだけ（save_talk_day で残し、会話は続ける。設計判断 104）
-- -----------------------------------------------------------------------------
select pg_temp.start_talk('d', 'j', '2099-12-06');
select throws_ok(
  $$ select public.save_talk_day(pg_temp.sid('d', 'j'), 1, pg_temp.msgs(0, array[60, 120, 180, 240, 300, 360]),
       '{}', 72, '[{"speaker": "b", "category": "solicitation", "excerpt": "投資の勉強会に来ませんか"}]') $$,
  '22023', 'conversations with blocking flags must be withheld',
  '見せてはいけない内容が見つかった晩は、見せる形では残せない'
);
select throws_ok(
  $$ select public.save_talk_day(pg_temp.sid('d', 'j'), 1, pg_temp.msgs(0, array[60, 120, 180, 240, 300, 360]),
       '{}', 72, '[]',
       '[{"side": "a", "decision": "ng", "score": 0.1, "reasons": [],
          "concerns": [{"category": "harassment", "excerpt": "ひどい言い方"}]}]') $$,
  '22023', 'conversations with blocking flags must be withheld',
  '判定の AI が見せてはいけない内容を見つけたときも、見せる形では残せない'
);
select throws_ok(
  $$ select public.withhold_talk_day(pg_temp.sid('d', 'j'), 1, pg_temp.msgs(0, array[60, 120]), '{}',
       '[{"speaker": "b", "category": "solicitation_sign", "excerpt": "副業の勉強会を主宰しています"}]') $$,
  '22023', 'flags must include a blocking category',
  '知らせるだけの内容では、見せずに終えない（save_talk_day で残す）'
);
select is(
  public.withhold_talk_day(pg_temp.sid('d', 'j'), 1, pg_temp.msgs(0, array[60, 120, 180, 240, 300, 360]),
    '{"total_tokens": 7}',
    '[{"speaker": "b", "category": "solicitation", "excerpt": "投資の勉強会に来ませんか"},
      {"speaker": "a", "category": "solicitation_sign", "excerpt": "副業の話"}]'),
  '{"status": "done", "withheld": true}'::jsonb,
  '1晩目に見つかったら、見せずに会話を終える'
);
select is(
  (select row(s.status, s.ended_reason, s.days_done, s.talk_started_on,
              (select count(*) from public.proposals p where p.session_id = s.id),
              (select count(*) from public.agent_messages m where m.session_id = s.id and m.visible_at is null),
              (s.token_usage ->> 'total_tokens')::int)::text
   from public.agent_sessions s where s.id = pg_temp.sid('d', 'j')),
  '(done,flagged,1,2099-12-06,0,6,7)',
  '1晩目なら AIマッチングを作らない（2人とも知らない）。発言は見せる時刻なしで残す（運営だけが見る）'
);
select set_eq(
  $$ select flagged_user_id, category::text from public.conversation_flags where session_id = pg_temp.sid('d', 'j') $$,
  $$ values (pg_temp.u('j'), 'solicitation'), (pg_temp.u('d'), 'solicitation_sign') $$,
  '見つかった内容は、発言した側の本人に結び付けて運営に知らせる'
);
select is(
  (select array_agg(outcome || ':' || (token_usage ->> 'total_tokens')) from private.talk_usage
   where session_id = pg_temp.sid('d', 'j')),
  array['withheld:7'],
  '晩ごとの記録に、見せずに終えたことと使ったトークンを残す（1日のトークンに数える）'
);
select is(
  public.withhold_talk_day(pg_temp.sid('d', 'j'), 1, pg_temp.msgs(0, array[60]), '{"total_tokens": 2}',
    '[{"speaker": "b", "category": "solicitation", "excerpt": "投資の勉強会に来ませんか"}]'),
  '{"status": "done", "withheld": false}'::jsonb,
  '終えた会話には残さない（使ったトークンだけ数える）'
);

-- 2晩目に見つかった（発言は [-300, -240, -180, -120, -60, 30] 分。5つめまでが見えている）
select pg_temp.start_talk('e', 'j', '2099-12-06');
select public.save_talk_day(pg_temp.sid('e', 'j'), 1, pg_temp.msgs(0, array[-300, -240, -180, -120, -60, 30]),
                            '{}', 72);
update public.proposals set likes_from = now() - interval '1 minute' where session_id = pg_temp.sid('e', 'j');
select is(pg_temp.respond('e', 'j', 'e', true), 'accepted/false', 'いいねして、お相手の返事を待っている');
select pg_temp.claim('e', 'j', '2099-12-07');
select is(
  public.withhold_talk_day(pg_temp.sid('e', 'j'), 2, pg_temp.msgs(6, array[400, 500, 600, 700, 800, 900]),
    '{}', '[{"speaker": "a", "category": "harassment", "excerpt": "ひどい言い方"}]'),
  '{"status": "done", "withheld": true}'::jsonb,
  '2晩目に見つかったら、見せずに会話を終える'
);
select is(
  (select row(s.status, s.ended_reason, s.days_done,
              (select count(*) from public.agent_messages m where m.session_id = s.id and m.visible_at is null),
              (select count(*) from public.agent_messages m where m.session_id = s.id and m.visible_at is not null))::text
   from public.agent_sessions s where s.id = pg_temp.sid('e', 'j')),
  '(done,flagged,2,6,5)',
  '見えている所までで会話を終える。見つかった晩の発言は見せる時刻なしで残し、まだ見えていない前の晩の発言は消す'
);
select set_eq(
  $$ select user_id, status::text as status, talk_ends_at = now() - interval '60 minutes' as ended_then
     from public.proposals where session_id = pg_temp.sid('e', 'j') $$,
  $$ values (pg_temp.u('e'), 'accepted', true), (pg_temp.u('j'), 'expired', true) $$,
  '返事を待っている提案は期限切れにする（ブロック・利用停止と同じ見え方）'
);
select is(
  pg_temp.as_user('e', format($$ select count(*)::text from public.agent_messages where session_id = %L $$,
                              pg_temp.sid('e', 'j'))),
  '5',
  '本人は、見つかった晩の発言を読めない（見えていた所まで）'
);
select is(
  (select count(*) from public.claim_talk_notifications(200, true)
   where proposal_id in (pg_temp.pid('e', 'j', 'e'), pg_temp.pid('e', 'j', 'j'))),
  0::bigint,
  '不適切な内容で止めた会話は、いいねして待っている人にも終わりを知らせない'
);

select * from finish();
rollback;
