-- =============================================================================
-- 毎晩の AI どうしの会話の数を、1日1行、非公開の表に残す（設計判断 232。オーナーの判断、2026-12-18）
--
-- 架空の利用者の入れ替え（設計判断 227。日本時間の11:35）で人を消すと、on delete cascade で、その人の会話・発言・
-- 判定と、晩ごとのトークンの記録（private.talk_usage）も消え、前の晩の組の数・費用・発言の数をあとから数え直せない
-- （2026-12-18 の定期の確かめで見つけた）。そこで、入れ替えより前の11:15に、その日の1時のバッチ（run_date が今日）の
-- 数を private.talk_night_stats に1日1行残す。
--   ・残すのは数だけ。会話の中身・判定の理由・利用者や会話の ID は残さない
--   ・架空の利用者に限らず、その晩に話したすべての会話を数える（架空どうしの組の数は別の列に分ける）
--   ・表は利用者も会話も参照しないので、人や会話が消えても行は残る
--   ・後片付け（cleanup_test_agents()）でも、この定期実行は外さない
-- =============================================================================

create table private.talk_night_stats (
  run_date date primary key,
  pair_nights integer not null,
  pair_nights_by_day jsonb not null,
  fictional_pair_nights integer not null,
  outcomes jsonb not null,
  llm_calls bigint not null,
  input_tokens bigint not null,
  output_tokens bigint not null,
  cache_creation_input_tokens bigint not null,
  cache_read_input_tokens bigint not null,
  usage_by_kind jsonb not null,
  first_recorded_at timestamptz,
  last_recorded_at timestamptz,
  night_seconds_avg numeric,
  night_seconds_p50 numeric,
  night_seconds_max numeric,
  messages integer not null,
  empty_messages integer not null,
  message_chars_avg numeric,
  message_chars_max integer,
  deferring_messages integer not null,
  deferring_pair_nights integer not null,
  messages_by_strictness jsonb not null,
  judgments integer not null,
  judgments_ok integer not null,
  judgment_score_avg numeric,
  sessions_by_state jsonb not null,
  engine_versions text[] not null,
  recorded_at timestamptz not null default now()
);
comment on table private.talk_night_stats is
  '毎晩の AI どうしの会話（数晩の会話。設計判断 197）の数を、バッチの日（run_date）ごとに1行残す（設計判断 232）。'
  '日本時間の11:15の定期実行（sakini-talk-night-stats）が、架空の利用者の入れ替え（11:35）より前に、その日の分を書く。'
  '数だけを残し、会話の中身・判定の理由・利用者や会話の ID は残さない。人や会話が消えても行は残る。'
  '列を足すときは private.talk_night_stats_of も直す';
comment on column private.talk_night_stats.run_date is
  'バッチの日（日本時間。private.talk_usage の run_date。1時のバッチならその日）';
comment on column private.talk_night_stats.pair_nights is
  '組晩の数：その日に話そうとした（会話, 何晩目）の数。やり直し・あきらめた晩も1つと数える';
comment on column private.talk_night_stats.pair_nights_by_day is
  '何晩目ごとの組晩の数（{"1": 13, "2": 10, "3": 4} の形）';
comment on column private.talk_night_stats.fictional_pair_nights is
  '組晩のうち、2人とも架空の利用者（SES のテスト用の宛先で、review_accounts の counterpart）の数';
comment on column private.talk_night_stats.outcomes is
  'private.talk_usage の結果ごとの行の数（saved 残した・withheld 見せずに終えた・skipped 会話がもう止まっていた・'
  'retry やり直す・failed あきらめた。0 も入れる）';
comment on column private.talk_night_stats.llm_calls is 'Claude を呼んだ回数（やり直し・あきらめた晩の分も含む）';
comment on column private.talk_night_stats.input_tokens is '入力のトークン（キャッシュを除く）';
comment on column private.talk_night_stats.output_tokens is '出力のトークン';
comment on column private.talk_night_stats.cache_creation_input_tokens is 'キャッシュに書いた入力のトークン';
comment on column private.talk_night_stats.cache_read_input_tokens is 'キャッシュから読んだ入力のトークン';
comment on column private.talk_night_stats.usage_by_kind is
  '呼び出しの種類ごと（agent 発言・review 安全の確かめ・judge AIの感想）の回数と4つのトークン';
comment on column private.talk_night_stats.first_recorded_at is
  'その日の private.talk_usage の最初の記録の時刻（バッチの最初の会話が終わったころ）';
comment on column private.talk_night_stats.last_recorded_at is
  'その日の private.talk_usage の最後の記録の時刻（バッチの最後の会話が終わったころ）';
comment on column private.talk_night_stats.night_seconds_avg is
  '残した・見せずに終えた晩の、1組1晩の所要の平均（秒。その晩に始めた時刻 started_at から記録まで）';
comment on column private.talk_night_stats.night_seconds_p50 is '1組1晩の所要の中央値（秒）';
comment on column private.talk_night_stats.night_seconds_max is '1組1晩の所要の最大（秒）';
comment on column private.talk_night_stats.messages is
  '残した・見せずに終えた晩の発言の数（見せずに終えた晩の、本人に見せない発言も含む）';
comment on column private.talk_night_stats.empty_messages is '空の発言（空白だけを含む）の数';
comment on column private.talk_night_stats.message_chars_avg is '発言の文字数の平均';
comment on column private.talk_night_stats.message_chars_max is '発言の文字数の最大';
comment on column private.talk_night_stats.deferring_messages is
  '「本人に聞いてみます」などと答えを保留した発言の数（設計判断 226 の⑦・230 の⑥と同じ数え方）';
comment on column private.talk_night_stats.deferring_pair_nights is '保留した発言が1つ以上ある組晩の数';
comment on column private.talk_night_stats.messages_by_strictness is
  '話した側の人物像の答え方の段階（style の strictness。strict・balanced・playful。段階のない人物像は none で、'
  'ワーカーは既定のふつうで話す）ごとの、発言の数（messages）と保留した発言の数（deferring）';
comment on column private.talk_night_stats.judgments is
  'その日に作った AIの感想（判定）の数（最後の晩の会話の2人分）';
comment on column private.talk_night_stats.judgments_ok is 'AIの感想のうち OK の数';
comment on column private.talk_night_stats.judgment_score_avg is 'AIの感想の点数の平均';
comment on column private.talk_night_stats.sessions_by_state is
  'その日に話した会話の、記録したときの状態ごとの数（終えた理由 ended_reason があればそれ、なければ status）';
comment on column private.talk_night_stats.engine_versions is 'その日に話した会話の、会話の指示の版（talk-v5 など）';
comment on column private.talk_night_stats.recorded_at is 'この行を書いた時刻';
-- 利用者と service role からは読めない（運営は SQL エディタ（postgres）で読む）
revoke all on table private.talk_night_stats from public, anon, authenticated, service_role;

-- jsonb のトークンの数を読む（数でない値・ないときは 0。小数は切り捨てる。private.sum_token_usage と同じく数だけを数える）
create function private.token_count(p_usage jsonb, p_key text)
returns bigint
language sql
immutable
set search_path = ''
as $$
  select case when jsonb_typeof(p_usage -> p_key) = 'number' then trunc((p_usage -> p_key)::numeric)::bigint else 0 end;
$$;
comment on function private.token_count(jsonb, text) is
  'トークンの記録（jsonb）の p_key の数。数でない値・ないときは 0（設計判断 232）';
revoke all on function private.token_count(jsonb, text) from public, anon, authenticated, service_role;

-- その日の数を数える（書かない。今の数の確かめにも使える）
create function private.talk_night_stats_of(p_run_date date)
returns private.talk_night_stats
language sql
stable
set search_path = ''
as $$
  with night_usage as (
    select u.session_id, u.day, u.outcome, u.token_usage, u.created_at
    from private.talk_usage u
    where u.run_date = p_run_date
  ),
  fictional as (
    -- 架空の利用者：SES のテスト用の宛先で、審査用アカウントの counterpart に載っている人（retire_test_agents と同じ）
    select au.id
    from auth.users au
    join public.review_accounts ra on ra.user_id = au.id and ra.role = 'counterpart'
    where au.email like 'success+sakini-test-agent-%@simulator.amazonses.com'
  ),
  nights as (
    select n.session_id, n.day,
           exists (select 1 from fictional f where f.id = s.user_a)
             and exists (select 1 from fictional f where f.id = s.user_b) as fictional_pair
    from (select distinct nu.session_id, nu.day from night_usage nu) n
    join public.agent_sessions s on s.id = n.session_id
  ),
  kept as (
    -- 発言を残した晩（saved）と、見せずに終えた晩（withheld）。同じ晩に2行あれば新しいほう
    select distinct on (nu.session_id, nu.day) nu.session_id, nu.day, nu.created_at
    from night_usage nu
    where nu.outcome in ('saved', 'withheld')
    order by nu.session_id, nu.day, nu.created_at desc
  ),
  msgs as (
    select m.session_id, m.day, m.content,
           coalesce(ap.style ->> 'strictness', 'none') as strictness,
           m.content ~ '本人に(も)?(聞|き[いかきくけこっ]|尋ね|たずね|確認|確かめ)' as deferring
    from kept k
    join public.agent_messages m on m.session_id = k.session_id and m.day = k.day
    join public.agent_sessions s on s.id = k.session_id
    left join public.agent_personas ap
      on ap.id = case when m.speaker = 'a' then s.persona_a_id else s.persona_b_id end
  ),
  durations as (
    -- 始めた時刻は晩ごとに書き換わるので、会話の run_date がその日のときだけ数える
    select extract(epoch from k.created_at - s.started_at)::double precision as secs
    from kept k
    join public.agent_sessions s on s.id = k.session_id
    where s.run_date = p_run_date and s.started_at is not null
  ),
  judged as (
    select j.decision, j.score
    from public.agent_judgments j
    where j.session_id in (select nu.session_id from night_usage nu)
      and (j.created_at at time zone 'Asia/Tokyo')::date = p_run_date
  ),
  kinds as (
    select e.key as kind,
           sum(private.token_count(e.value, 'llm_calls')) as llm_calls,
           sum(private.token_count(e.value, 'input_tokens')) as input_tokens,
           sum(private.token_count(e.value, 'output_tokens')) as output_tokens,
           sum(private.token_count(e.value, 'cache_creation_input_tokens')) as cache_creation_input_tokens,
           sum(private.token_count(e.value, 'cache_read_input_tokens')) as cache_read_input_tokens
    from night_usage nu
    cross join lateral jsonb_each(
      case when jsonb_typeof(nu.token_usage -> 'by_kind') = 'object' then nu.token_usage -> 'by_kind'
           else '{}'::jsonb end) e
    group by e.key
  ),
  sessions_now as (
    select s.id, coalesce(s.ended_reason, s.status::text) as state, s.run_date, s.engine_version
    from public.agent_sessions s
    where s.id in (select nu.session_id from night_usage nu)
  )
  select
    p_run_date,
    (select count(*) from nights)::integer,
    coalesce((select jsonb_object_agg(d.day::text, d.n)
              from (select nt.day, count(*) as n from nights nt group by nt.day) d), '{}'::jsonb),
    (select count(*) from nights nt where nt.fictional_pair)::integer,
    jsonb_build_object(
      'saved', (select count(*) from night_usage nu where nu.outcome = 'saved'),
      'withheld', (select count(*) from night_usage nu where nu.outcome = 'withheld'),
      'skipped', (select count(*) from night_usage nu where nu.outcome = 'skipped'),
      'retry', (select count(*) from night_usage nu where nu.outcome = 'retry'),
      'failed', (select count(*) from night_usage nu where nu.outcome = 'failed')),
    (select coalesce(sum(private.token_count(nu.token_usage, 'llm_calls')), 0) from night_usage nu)::bigint,
    (select coalesce(sum(private.token_count(nu.token_usage, 'input_tokens')), 0) from night_usage nu)::bigint,
    (select coalesce(sum(private.token_count(nu.token_usage, 'output_tokens')), 0) from night_usage nu)::bigint,
    (select coalesce(sum(private.token_count(nu.token_usage, 'cache_creation_input_tokens')), 0)
     from night_usage nu)::bigint,
    (select coalesce(sum(private.token_count(nu.token_usage, 'cache_read_input_tokens')), 0) from night_usage nu)::bigint,
    coalesce((select jsonb_object_agg(k.kind, jsonb_build_object(
                'llm_calls', k.llm_calls,
                'input_tokens', k.input_tokens,
                'output_tokens', k.output_tokens,
                'cache_creation_input_tokens', k.cache_creation_input_tokens,
                'cache_read_input_tokens', k.cache_read_input_tokens))
              from kinds k), '{}'::jsonb),
    (select min(nu.created_at) from night_usage nu),
    (select max(nu.created_at) from night_usage nu),
    (select round(avg(d.secs)::numeric, 1) from durations d),
    (select round((percentile_cont(0.5) within group (order by d.secs))::numeric, 1) from durations d),
    (select round(max(d.secs)::numeric, 1) from durations d),
    (select count(*) from msgs)::integer,
    (select count(*) from msgs m where btrim(m.content, E' \t\r\n\u3000') = '')::integer,
    (select round(avg(char_length(m.content)), 1) from msgs m),
    (select max(char_length(m.content)) from msgs m),
    (select count(*) from msgs m where m.deferring)::integer,
    (select count(*) from (select distinct m.session_id, m.day from msgs m where m.deferring) x)::integer,
    coalesce((select jsonb_object_agg(x.strictness, jsonb_build_object('messages', x.n, 'deferring', x.deferring))
              from (select m.strictness, count(*) as n, count(*) filter (where m.deferring) as deferring
                    from msgs m group by m.strictness) x), '{}'::jsonb),
    (select count(*) from judged)::integer,
    (select count(*) from judged j where j.decision = 'ok')::integer,
    (select round(avg(j.score), 3) from judged j),
    coalesce((select jsonb_object_agg(x.state, x.n)
              from (select sn.state, count(*) as n from sessions_now sn group by sn.state) x), '{}'::jsonb),
    coalesce((select array_agg(distinct sn.engine_version order by sn.engine_version)
              from sessions_now sn where sn.run_date = p_run_date), '{}'::text[]),
    now();
$$;
comment on function private.talk_night_stats_of(date) is
  'その日（バッチの日）の毎晩の会話の数を数えて返す（書かない。設計判断 232）。入れ替えで消えた人の分は数えられない';
revoke all on function private.talk_night_stats_of(date) from public, anon, authenticated, service_role;

-- その日の数を表に書く。まだ来ていない日は書かない。書いてある日は、p_replace => true のときだけ書き直す
-- （入れ替えの後に書き直すと、消えた人の分だけ数が減るため）
create function private.record_talk_night_stats(
  p_run_date date default (now() at time zone 'Asia/Tokyo')::date,
  p_replace boolean default false
)
returns private.talk_night_stats
language plpgsql
set search_path = ''
as $$
declare
  v_row private.talk_night_stats;
begin
  if p_run_date is null or p_replace is null then
    raise exception 'p_run_date and p_replace must not be null' using errcode = '22023';
  end if;
  if p_run_date > (now() at time zone 'Asia/Tokyo')::date then
    raise exception 'run_date % has not come yet', p_run_date using errcode = '22023';
  end if;

  -- 同じ日を2つの実行が同時に書かないように
  perform pg_advisory_xact_lock(hashtext('sakini-talk-night-stats'));

  if exists (select 1 from private.talk_night_stats t where t.run_date = p_run_date) then
    if not p_replace then
      raise exception 'talk night stats for % are already recorded', p_run_date
        using errcode = '55000',
              hint = 'pass p_replace => true to record them again (the numbers drop after test agents are retired)';
    end if;
    delete from private.talk_night_stats t where t.run_date = p_run_date;
  end if;

  insert into private.talk_night_stats
  select * from private.talk_night_stats_of(p_run_date)
  returning * into v_row;
  return v_row;
end;
$$;
comment on function private.record_talk_night_stats(date, boolean) is
  'その日（既定は日本時間の今日）の毎晩の会話の数を private.talk_night_stats に書き、書いた行を返す（設計判断 232）。'
  'まだ来ていない日は 22023。書いてある日は、p_replace => true のときだけ書き直す（ないときは 55000）';
revoke all on function private.record_talk_night_stats(date, boolean) from public, anon, authenticated, service_role;

-- 日本時間の11:15（UTC 2:15）に1日1回、その日の1時のバッチの数を書く。架空の利用者の入れ替え
-- （sakini-test-agents-retire。11:35）より前なので、その日に消える人の分も入る。同じ日を手で書いていても書き直す
select cron.schedule('sakini-talk-night-stats', '15 2 * * *',
                     'select private.record_talk_night_stats(p_replace => true)');
