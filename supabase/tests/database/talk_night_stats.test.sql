-- 毎晩の数の記録（設計判断 232）：その日の晩の組の数・結果・トークン・所要・発言・判定の数を1日1行残し、
-- 入れ替え（cascade）で人や会話が消えても行は残る。まだ来ていない日と、書いてある日の上書き（p_replace なし）は止める。
-- 利用者と service role からは読めず・呼べない
-- バッチの日は過去の固定の日（2026-01-10・2026-01-11）にし、時刻は日本時間で作る
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

-- ---------------------------------------------------------------------------
-- 権限と定期実行
-- ---------------------------------------------------------------------------
select ok(
  not has_function_privilege('anon', 'private.record_talk_night_stats(date, boolean)', 'execute')
  and not has_function_privilege('authenticated', 'private.record_talk_night_stats(date, boolean)', 'execute')
  and not has_function_privilege('service_role', 'private.record_talk_night_stats(date, boolean)', 'execute'),
  'record_talk_night_stats は anon・authenticated・service_role から実行できない'
);
select ok(
  not has_function_privilege('anon', 'private.talk_night_stats_of(date)', 'execute')
  and not has_function_privilege('authenticated', 'private.talk_night_stats_of(date)', 'execute')
  and not has_function_privilege('service_role', 'private.talk_night_stats_of(date)', 'execute')
  and not has_function_privilege('anon', 'private.token_count(jsonb, text)', 'execute')
  and not has_function_privilege('authenticated', 'private.token_count(jsonb, text)', 'execute')
  and not has_function_privilege('service_role', 'private.token_count(jsonb, text)', 'execute'),
  'talk_night_stats_of・token_count も anon・authenticated・service_role から実行できない'
);
select ok(
  not has_table_privilege('anon', 'private.talk_night_stats', 'select')
  and not has_table_privilege('authenticated', 'private.talk_night_stats', 'select')
  and not has_table_privilege('service_role', 'private.talk_night_stats', 'select'),
  '毎晩の数の表は anon・authenticated・service_role から読めない'
);
select results_eq(
  $$ select schedule, command from cron.job where jobname = 'sakini-talk-night-stats' $$,
  $$ values ('15 2 * * *'::text, 'select private.record_talk_night_stats(p_replace => true)'::text) $$,
  '日本時間の11:15（UTC 2:15。入れ替えの11:35より前）に、その日の晩の数を書く定期実行がある'
);
select is(
  array[private.token_count('{"a": 5}', 'a'), private.token_count('{"a": "5"}', 'a'), private.token_count('{}', 'a'),
        private.token_count('{"a": 2.9}', 'a'), private.token_count('[1]', 'a'), private.token_count(null, 'a'),
        private.token_count('{"a": null}', 'a')],
  array[5, 0, 0, 2, 0, 0, 0]::bigint[],
  'token_count は数だけを数える（文字列・null・ないとき・オブジェクトでないときは 0、小数は切り捨て）'
);

-- ---------------------------------------------------------------------------
-- 準備：架空の利用者4人（f1〜f4）と、架空でない利用者1人（r1）。答え方の段階は f1 きっちり・f2 ノリ重視・
-- f4 ふつう、f3 と r1 はなし
-- ---------------------------------------------------------------------------
-- ローカルにデータが残っていても結果が変わらないよう、このトランザクションの中だけ消す（最後に rollback する）
delete from public.agent_sessions;
delete from private.talk_night_stats;
delete from auth.users where email like 'success+sakini-test-agent-%@simulator.amazonses.com';

create function pg_temp.u(p text) returns uuid language sql immutable as $$
  select case p
    when 'f1' then '5a700000-0000-4000-8000-000000000001'
    when 'f2' then '5a700000-0000-4000-8000-000000000002'
    when 'f3' then '5a700000-0000-4000-8000-000000000003'
    when 'f4' then '5a700000-0000-4000-8000-000000000004'
    when 'r1' then '5a700000-0000-4000-8000-000000000005'
  end::uuid;
$$;

-- 2人の会話
create function pg_temp.sid(p_x text, p_y text) returns uuid language sql stable as $$
  select s.id from public.agent_sessions s
  where least(s.user_a, s.user_b) = least(pg_temp.u(p_x), pg_temp.u(p_y))
    and greatest(s.user_a, s.user_b) = greatest(pg_temp.u(p_x), pg_temp.u(p_y));
$$;

-- 会話を始めたところ（p_run_date の日本時間 p_started に始めた）
create function pg_temp.talk(p_x text, p_y text, p_run_date date, p_started time, p_status text, p_ended text)
returns void language sql as $$
  insert into public.agent_sessions (user_a, user_b, persona_a_id, persona_b_id, engine_name, engine_version,
                                     status, attempt, run_date, started_at, talk_days, turns_per_day, ended_reason)
  select pg_temp.u(p_x), pg_temp.u(p_y), pa.id, pb.id, 'simple', 'talk-v5', p_status::public.session_status, 1,
         p_run_date, (p_run_date + p_started) at time zone 'Asia/Tokyo', 3, 2, p_ended
  from public.agent_personas pa, public.agent_personas pb
  where pa.user_id = pg_temp.u(p_x) and pa.is_active and pb.user_id = pg_temp.u(p_y) and pb.is_active;
$$;

-- 次の晩を話したところ（始めた時刻・バッチの日・版は晩ごとに書き換わる）
create function pg_temp.night(p_x text, p_y text, p_run_date date, p_started time, p_status text, p_ended text,
                              p_version text default 'talk-v5') returns void language sql as $$
  update public.agent_sessions
  set run_date = p_run_date, started_at = (p_run_date + p_started) at time zone 'Asia/Tokyo',
      status = p_status::public.session_status, ended_reason = p_ended, engine_version = p_version
  where id = pg_temp.sid(p_x, p_y);
$$;

-- 晩ごとのトークンの記録（日本時間 p_at に書いた）
create function pg_temp.used(p_x text, p_y text, p_day integer, p_run_date date, p_outcome text, p_at time,
                             p_usage jsonb) returns void language sql as $$
  insert into private.talk_usage (session_id, day, run_date, outcome, token_usage, created_at)
  values (pg_temp.sid(p_x, p_y), p_day, p_run_date, p_outcome, p_usage,
          (p_run_date + p_at) at time zone 'Asia/Tokyo');
$$;

-- その晩の発言（p_first_turn 番から。偶数番は a、奇数番は b。p_shown が false なら本人に見せない発言）
create function pg_temp.said(p_x text, p_y text, p_day integer, p_first_turn integer, p_contents text[],
                             p_shown boolean default true) returns void language sql as $$
  insert into public.agent_messages (session_id, turn, speaker, content, day, visible_at)
  select pg_temp.sid(p_x, p_y), p_first_turn + o.i::integer - 1,
         (case when (p_first_turn + o.i::integer - 1) % 2 = 0 then 'a' else 'b' end)::public.session_side,
         o.c, p_day, case when p_shown then now() end
  from unnest(p_contents) with ordinality as o (c, i);
$$;

-- AIの感想（判定）
create function pg_temp.judged(p_x text, p_y text, p_side text, p_decision text, p_score numeric,
                               p_at timestamptz) returns void language sql as $$
  insert into public.agent_judgments (session_id, side, decision, score, created_at)
  values (pg_temp.sid(p_x, p_y), p_side::public.session_side, p_decision::public.judgment_decision, p_score, p_at);
$$;

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                        raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000', pg_temp.u(v.k), 'authenticated', 'authenticated', v.email, '', now(),
       '{"provider":"email","providers":["email"]}', '{}', now(), now()
from (values
  ('f1', 'success+sakini-test-agent-991@simulator.amazonses.com'),
  ('f2', 'success+sakini-test-agent-992@simulator.amazonses.com'),
  ('f3', 'success+sakini-test-agent-993@simulator.amazonses.com'),
  ('f4', 'success+sakini-test-agent-994@simulator.amazonses.com'),
  ('r1', 'talk-stats-real@example.com')
) as v (k, email);

insert into public.review_accounts (user_id, role)
select pg_temp.u(k), 'counterpart' from unnest(array['f1', 'f2', 'f3', 'f4']) as k;

select public.create_persona_version(pg_temp.u(v.k), '人物像', '{}', v.style::jsonb, 'test-seed', '2')
from (values
  ('f1', '{"strictness": "strict"}'), ('f2', '{"strictness": "playful"}'), ('f3', '{}'),
  ('f4', '{"strictness": "balanced"}'), ('r1', '{}')
) as v (k, style);

-- ---------------------------------------------------------------------------
-- 1. 2026-01-10 の晩：3組が1晩目を話し、f1×f3 は1晩で話し終えた（AIの感想は2人とも OK）
-- ---------------------------------------------------------------------------
select pg_temp.talk('f1', 'f2', '2026-01-10', '01:00:00', 'talking', null);
select pg_temp.talk('f4', 'f1', '2026-01-10', '01:00:00', 'talking', null);
select pg_temp.talk('f1', 'f3', '2026-01-10', '01:00:05', 'done', 'completed');
select pg_temp.used('f1', 'f2', 1, '2026-01-10', 'saved', '01:00:15',
  '{"input_tokens": 100, "output_tokens": 20, "llm_calls": 1,
    "by_kind": {"agent": {"input_tokens": 100, "output_tokens": 20, "llm_calls": 1}}}');
select pg_temp.used('f4', 'f1', 1, '2026-01-10', 'saved', '01:00:25',
  '{"input_tokens": 200, "output_tokens": 30, "llm_calls": 2}');
select pg_temp.used('f1', 'f3', 1, '2026-01-10', 'saved', '01:00:45',
  '{"input_tokens": 300, "output_tokens": 50, "llm_calls": 3}');
select pg_temp.said('f1', 'f2', 1, 0, array['はじめまして', '本人に聞いてみます']);
select pg_temp.said('f4', 'f1', 1, 0, array['よろしく', 'どうも']);
select pg_temp.said('f1', 'f3', 1, 0, array['こんばんは', 'おやすみ']);
select pg_temp.judged('f1', 'f3', 'a', 'ok', 0.9, '2026-01-10 01:00:45+09');
select pg_temp.judged('f1', 'f3', 'b', 'ok', 0.7, '2026-01-10 01:00:45+09');

select is(
  (select row(pair_nights, fictional_pair_nights, judgments, judgments_ok, judgment_score_avg,
              night_seconds_avg, night_seconds_p50, night_seconds_max, messages, deferring_messages)::text
   from private.record_talk_night_stats('2026-01-10')),
  '(3,3,2,2,0.800,26.7,25.0,40.0,6,1)',
  'その日の晩の数を書く（組晩・架空どうし・AIの感想・1組1晩の所要の平均と中央値と最大・発言・保留した発言）'
);

-- ---------------------------------------------------------------------------
-- 2. 2026-01-11 の晩：続きの晩2組（f4×f1 は最後の晩で、版だけ talk-v4）と、1晩目の4組
--   f3×r1 は一度やり直してから残し、f2×f4 は見せずに終え、f3×f4 はあきらめ、r1×f2 はもう止まっていた
-- ---------------------------------------------------------------------------
select pg_temp.night('f1', 'f2', '2026-01-11', '01:00:00', 'talking', null);
select pg_temp.night('f4', 'f1', '2026-01-11', '01:00:00', 'done', 'completed', 'talk-v4');
select pg_temp.talk('f3', 'r1', '2026-01-11', '01:00:10', 'talking', null);
select pg_temp.talk('f2', 'f4', '2026-01-11', '01:00:30', 'done', 'flagged');
select pg_temp.talk('f3', 'f4', '2026-01-11', '01:00:35', 'failed', null);
select pg_temp.talk('r1', 'f2', '2026-01-11', '01:00:00', 'done', 'blocked');
select pg_temp.used('f1', 'f2', 2, '2026-01-11', 'saved', '01:00:20',
  '{"input_tokens": 1000, "output_tokens": 200, "cache_creation_input_tokens": 50, "cache_read_input_tokens": 300,
    "llm_calls": 3,
    "by_kind": {"agent": {"input_tokens": 800, "output_tokens": 150, "cache_creation_input_tokens": 50,
                          "cache_read_input_tokens": 300, "llm_calls": 2},
                "review": {"input_tokens": 200, "output_tokens": 50, "llm_calls": 1}}}');
select pg_temp.used('f3', 'r1', 1, '2026-01-11', 'retry', '01:00:05',
  '{"input_tokens": 100, "output_tokens": 10, "llm_calls": 1,
    "by_kind": {"agent": {"input_tokens": 100, "output_tokens": 10, "llm_calls": 1}}}');
select pg_temp.used('f3', 'r1', 1, '2026-01-11', 'saved', '01:00:40',
  '{"input_tokens": 500, "output_tokens": "abc", "llm_calls": 2, "by_kind": "broken"}');
select pg_temp.used('f4', 'f1', 2, '2026-01-11', 'saved', '01:00:50',
  '{"input_tokens": 700, "output_tokens": 300, "cache_read_input_tokens": 100, "llm_calls": 4,
    "by_kind": {"agent": {"input_tokens": 400, "output_tokens": 150, "llm_calls": 2},
                "review": {"input_tokens": 100, "output_tokens": 50, "llm_calls": 1},
                "judge": {"input_tokens": 200, "output_tokens": 100, "cache_read_input_tokens": 100, "llm_calls": 1}}}');
select pg_temp.used('f2', 'f4', 1, '2026-01-11', 'withheld', '01:01:00',
  '{"input_tokens": 300, "output_tokens": 60, "llm_calls": 2,
    "by_kind": {"agent": {"input_tokens": 200, "output_tokens": 40, "llm_calls": 1},
                "review": {"input_tokens": 100, "output_tokens": 20, "llm_calls": 1}}}');
select pg_temp.used('f3', 'f4', 1, '2026-01-11', 'failed', '01:01:10', '{}');
select pg_temp.used('r1', 'f2', 1, '2026-01-11', 'skipped', '01:00:02', '{"input_tokens": 150.7}');
select pg_temp.said('f1', 'f2', 2, 2, array['本人に聞いてみますね', 'いいですね', '　', '週末は本人に確認します']);
select pg_temp.said('f3', 'r1', 1, 0, array['こんにちは', '本人にも聞いてみます']);
select pg_temp.said('f4', 'f1', 2, 2, array['楽しかったです', 'またね']);
select pg_temp.said('f2', 'f4', 1, 0, array['本人に尋ねます', '了解'], false);
select pg_temp.judged('f4', 'f1', 'a', 'ok', 0.8, '2026-01-11 01:00:50+09');
select pg_temp.judged('f4', 'f1', 'b', 'ng', 0.4, '2026-01-11 01:00:50+09');

create temporary table night2 as select * from private.record_talk_night_stats('2026-01-11');

select is((select pair_nights from night2), 6,
          '組晩は、その日に話そうとした（会話, 何晩目）の数（やり直した晩も1つ。あきらめた・止まっていた晩も数える）');
select is((select pair_nights_by_day from night2), '{"1": 4, "2": 2}'::jsonb, '何晩目ごとの組晩の数');
select is((select fictional_pair_nights from night2), 4, '架空どうしの組晩（架空でない人との組は数えない）');
select is(
  (select outcomes from night2),
  '{"saved": 3, "withheld": 1, "skipped": 1, "retry": 1, "failed": 1}'::jsonb,
  '結果ごとの行の数（0 も入れる）'
);
select is(
  (select row(llm_calls, input_tokens, output_tokens, cache_creation_input_tokens, cache_read_input_tokens)::text
   from night2),
  '(12,2750,570,50,400)',
  'トークンは、やり直し・あきらめた・止まっていた晩の分も足す（数でない値は 0、小数は切り捨て）'
);
select is(
  (select usage_by_kind from night2),
  '{"agent": {"llm_calls": 6, "input_tokens": 1500, "output_tokens": 350, "cache_creation_input_tokens": 50,
              "cache_read_input_tokens": 300},
    "review": {"llm_calls": 3, "input_tokens": 400, "output_tokens": 120, "cache_creation_input_tokens": 0,
               "cache_read_input_tokens": 0},
    "judge": {"llm_calls": 1, "input_tokens": 200, "output_tokens": 100, "cache_creation_input_tokens": 0,
              "cache_read_input_tokens": 100}}'::jsonb,
  '呼び出しの種類ごとの回数とトークン（種類の内訳がオブジェクトでない記録は飛ばす）'
);
select is(
  (select row(first_recorded_at, last_recorded_at) from night2)::text,
  row('2026-01-11 01:00:02+09'::timestamptz, '2026-01-11 01:01:10+09'::timestamptz)::text,
  'その日の最初と最後の記録の時刻'
);
select is(
  (select row(night_seconds_avg, night_seconds_p50, night_seconds_max)::text from night2),
  '(32.5,30.0,50.0)',
  '1組1晩の所要は、残した・見せずに終えた晩だけ（やり直した晩は、始め直した時刻から）'
);
select is(
  (select row(messages, empty_messages, message_chars_avg, message_chars_max)::text from night2),
  '(10,1,6.1,11)',
  '発言は、その日に残した・見せずに終えた晩の分だけ（前の晩の発言は数えない。空白だけの発言は空と数える）'
);
select is(
  (select row(deferring_messages, deferring_pair_nights)::text from night2),
  '(4,3)',
  '「本人に聞いてみます」などと保留した発言の数と、その組晩の数（見せずに終えた晩の発言も数える）'
);
select is(
  (select messages_by_strictness from night2),
  '{"strict": {"messages": 3, "deferring": 1}, "playful": {"messages": 3, "deferring": 2},
    "balanced": {"messages": 2, "deferring": 0}, "none": {"messages": 2, "deferring": 1}}'::jsonb,
  '話した側の人物像の答え方の段階ごとの、発言と保留した発言の数（段階のない人物像は none）'
);
select is(
  (select row(judgments, judgments_ok, judgment_score_avg)::text from night2),
  '(2,1,0.600)',
  'AIの感想は、その日に作った分だけ（前の日に話し終えた会話の分は数えない）'
);
select is(
  (select sessions_by_state from night2),
  '{"talking": 2, "completed": 1, "flagged": 1, "failed": 1, "blocked": 1}'::jsonb,
  'その日に話した会話の、書いたときの状態（終えた理由があればそれ）ごとの数'
);
select is((select engine_versions from night2), array['talk-v4', 'talk-v5'], 'その日に話した会話の、会話の指示の版');
select is(
  (select pair_nights from private.talk_night_stats where run_date = '2026-01-10'), 3,
  '次の日を書いても、前の日の行は変わらない'
);

-- ---------------------------------------------------------------------------
-- 3. 入れ替えで人が消えても、書いた行は残る。書いてある日は p_replace => true のときだけ書き直す
-- ---------------------------------------------------------------------------
delete from auth.users where id = pg_temp.u('f2');

select is(
  (select row(pair_nights, fictional_pair_nights, deferring_messages)::text
   from private.talk_night_stats where run_date = '2026-01-11'),
  '(6,4,4)',
  '入れ替えで人と会話が消えても、書いた行は残る'
);
select is(
  (select row(pair_nights, fictional_pair_nights, deferring_messages)::text
   from private.talk_night_stats_of('2026-01-11')),
  '(3,2,1)',
  '消えたあとに数え直すと、消えた人の会話の分だけ減る（だから入れ替えの前に書く）'
);
select throws_ok(
  $$ select private.record_talk_night_stats('2026-01-11') $$,
  '55000', null,
  '書いてある日は、p_replace => true なしでは書き直さない'
);
select is(
  (select pair_nights from private.talk_night_stats where run_date = '2026-01-11'), 6,
  '止めたときは、前の行のまま'
);
select is(
  (select pair_nights from private.record_talk_night_stats('2026-01-11', p_replace => true)), 3,
  'p_replace => true なら、いまの数で書き直す'
);
select throws_ok(
  $$ select private.record_talk_night_stats((now() at time zone 'Asia/Tokyo')::date + 1) $$,
  '22023', null,
  'まだ来ていない日は書かない'
);
select throws_ok(
  $$ select private.record_talk_night_stats(null) $$,
  '22023', null,
  '日が null なら書かない'
);

-- ---------------------------------------------------------------------------
-- 4. 既定は日本時間の今日。話した組がなくても0の行を書き、定期実行の形なら同じ日を書き直す
-- ---------------------------------------------------------------------------
create temporary table today_row as select * from private.record_talk_night_stats();

select is(
  (select run_date from today_row), (now() at time zone 'Asia/Tokyo')::date,
  '日を渡さなければ、日本時間の今日を書く'
);
select is(
  (select row(pair_nights, fictional_pair_nights, outcomes, pair_nights_by_day, usage_by_kind, llm_calls, messages,
              night_seconds_avg, judgments, messages_by_strictness, sessions_by_state, engine_versions)::text
   from today_row),
  row(0, 0, '{"saved": 0, "withheld": 0, "skipped": 0, "retry": 0, "failed": 0}'::jsonb, '{}'::jsonb, '{}'::jsonb,
      0, 0, null::numeric, 0, '{}'::jsonb, '{}'::jsonb, '{}'::text[])::text,
  '話した組がない日も、0 と空の行を書く（所要は null）'
);
select is(
  (select pair_nights from private.record_talk_night_stats(p_replace => true)), 0,
  '定期実行の形（p_replace => true）なら、同じ日をもう一度書いても止まらない'
);

-- ---------------------------------------------------------------------------
-- 5. 後片付け（事前登録の告知の前）でも、書いた行と定期実行は残る
-- ---------------------------------------------------------------------------
select public.cleanup_test_agents();

select is(
  (select count(*)::integer from private.talk_night_stats), 3,
  '後片付けで架空の利用者を全員消しても、書いた行は残る'
);
select ok(
  exists (select 1 from cron.job where jobname = 'sakini-talk-night-stats'),
  '後片付けでも、毎晩の数の定期実行は外さない'
);

select * from finish();
rollback;
