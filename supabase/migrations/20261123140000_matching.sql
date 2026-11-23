-- =============================================================================
-- サキニ：マッチング（M3）
--   * 日次バッチ用の関数（対象者の抽出、除外するペア、セッションの作成と完了、提案の期限切れ）
--   * 提案への回答と、双方承認でのマッチ成立（1トランザクション）
--   * 提案の相手・マッチの相手の表示用情報（本人の提案・マッチに限る）
--   * メッセージの既読（未読数の表示用）
-- =============================================================================

-- マッチごとの既読日時（未読数の計算に使う）
alter table public.matches
  add column a_last_read_at timestamptz,
  add column b_last_read_at timestamptz;

-- -----------------------------------------------------------------------------
-- 日次バッチ：対象者（提供エリア内・年齢確認済み・利用中・有効なペルソナあり・通報が閾値未満）
-- -----------------------------------------------------------------------------
create or replace function public.list_matching_candidates()
returns table (
  user_id uuid,
  display_name text,
  gender public.gender,
  seeking_gender public.gender,
  birth_date date,
  prefecture text,
  plan text,
  persona_id uuid,
  persona_text text,
  hard_constraints jsonb,
  style jsonb
)
language sql
stable
security definer
set search_path = ''
as $$
  with areas as (
    select jsonb_array_elements_text(value) as code
    from public.service_settings where key = 'service_area_prefectures'
  ),
  threshold as (
    select coalesce((select (value #>> '{}')::int from public.service_settings
                     where key = 'report_suspend_threshold'), 3) as n
  ),
  reported as (
    select reported_id, count(*) as open_reports
    from public.reports where status = 'open' group by reported_id
  )
  select p.user_id, p.display_name, p.gender, p.seeking_gender, p.birth_date, p.prefecture, p.plan,
         ap.id, ap.persona_text, ap.hard_constraints, ap.style
  from public.profiles p
  join public.agent_personas ap on ap.user_id = p.user_id and ap.is_active
  left join reported r on r.reported_id = p.user_id
  where p.status = 'active'
    and p.age_verified_at is not null
    and p.prefecture in (select code from areas)
    and p.gender is not null
    and p.seeking_gender is not null
    and p.birth_date is not null
    and coalesce(r.open_reports, 0) < (select n from threshold);
$$;

-- 日次バッチ：もうペアにしない組（ブロック関係、過去に会話した組）。user_x < user_y にそろえる
create or replace function public.list_excluded_pairs()
returns table (user_x uuid, user_y uuid)
language sql
stable
security definer
set search_path = ''
as $$
  select least(blocker_id, blocked_id), greatest(blocker_id, blocked_id) from public.blocks
  union
  select least(user_a, user_b), greatest(user_a, user_b) from public.agent_sessions;
$$;

-- 日次バッチ：選んだペアを queued のセッションとして作る（同じペアは作らない）
create or replace function public.create_agent_sessions(p_rows jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  insert into public.agent_sessions (
    user_a, user_b, persona_a_id, persona_b_id, engine_name, engine_version, status, run_date
  )
  select (r->>'user_a')::uuid, (r->>'user_b')::uuid,
         (r->>'persona_a_id')::uuid, (r->>'persona_b_id')::uuid,
         r->>'engine_name', r->>'engine_version', 'queued', (r->>'run_date')::date
  from jsonb_array_elements(p_rows) as r
  on conflict do nothing;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- 日次バッチ：会話の結果を保存し、双方 OK なら両者への提案を作る（1トランザクション）
create or replace function public.complete_agent_session(
  p_session_id uuid,
  p_messages jsonb,
  p_judgments jsonb,
  p_token_usage jsonb,
  p_create_proposals boolean,
  p_ttl_hours integer
)
returns table (proposal_id uuid, user_id uuid, counterpart_id uuid)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_session public.agent_sessions;
begin
  select * into v_session from public.agent_sessions where id = p_session_id for update;
  if not found then
    raise exception 'session not found' using errcode = 'P0002';
  end if;
  if v_session.status = 'done' then
    raise exception 'session already completed' using errcode = '55000';
  end if;

  delete from public.agent_messages where session_id = p_session_id;
  insert into public.agent_messages (session_id, turn, speaker, content)
  select p_session_id, (m->>'turn')::int, (m->>'speaker')::public.session_side, m->>'content'
  from jsonb_array_elements(p_messages) as m;

  delete from public.agent_judgments where session_id = p_session_id;
  insert into public.agent_judgments (session_id, side, decision, score, reasons)
  select p_session_id, (j->>'side')::public.session_side, (j->>'decision')::public.judgment_decision,
         (j->>'score')::numeric, coalesce(j->'reasons', '[]'::jsonb)
  from jsonb_array_elements(p_judgments) as j;

  update public.agent_sessions
  set status = 'done', token_usage = coalesce(p_token_usage, '{}'::jsonb), error = null,
      finished_at = now()
  where id = p_session_id;

  -- 会話の間にブロックされた組には提案を作らない
  if p_create_proposals and not exists (
    select 1 from public.blocks b
    where (b.blocker_id = v_session.user_a and b.blocked_id = v_session.user_b)
       or (b.blocker_id = v_session.user_b and b.blocked_id = v_session.user_a)
  ) then
    return query
      insert into public.proposals as pr (session_id, user_id, counterpart_id, expires_at)
      values
        (p_session_id, v_session.user_a, v_session.user_b, now() + make_interval(hours => p_ttl_hours)),
        (p_session_id, v_session.user_b, v_session.user_a, now() + make_interval(hours => p_ttl_hours))
      on conflict (session_id, user_id) do nothing
      returning pr.id, pr.user_id, pr.counterpart_id;
  end if;
end;
$$;

-- 日次バッチ：その日に使ったトークン数
create or replace function public.tokens_used_on(p_run_date date)
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum((token_usage->>'total_tokens')::bigint), 0)
  from public.agent_sessions
  where run_date = p_run_date;
$$;

-- 期限切れの提案を expired にする
create or replace function public.expire_proposals()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  update public.proposals set status = 'expired'
  where status = 'pending' and expires_at < now();
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- -----------------------------------------------------------------------------
-- 提案への回答。双方が「会ってみたい」ならマッチを作る
-- -----------------------------------------------------------------------------
create or replace function public.respond_to_proposal(
  p_proposal_id uuid,
  p_user_id uuid,
  p_accept boolean,
  p_likeness_rating smallint
)
returns table (status public.proposal_status, match_id uuid, counterpart_id uuid)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_proposal public.proposals;
  v_other public.proposals;
  v_session public.agent_sessions;
  v_match_id uuid;
begin
  if p_likeness_rating is null or p_likeness_rating not between 1 and 5 then
    raise exception 'likeness rating must be between 1 and 5' using errcode = '22023';
  end if;

  select * into v_proposal from public.proposals
  where id = p_proposal_id and user_id = p_user_id
  for update;
  if not found then
    raise exception 'proposal not found' using errcode = 'P0002';
  end if;
  if v_proposal.status <> 'pending' then
    raise exception 'proposal already answered' using errcode = '55000';
  end if;
  -- 期限切れは例外にせず expired を返す（例外にすると status の更新まで取り消されるため）
  if v_proposal.expires_at < now() then
    update public.proposals set status = 'expired' where id = p_proposal_id;
    return query select 'expired'::public.proposal_status, null::uuid, v_proposal.counterpart_id;
    return;
  end if;

  update public.proposals
  set status = case when p_accept then 'accepted'::public.proposal_status
                    else 'declined'::public.proposal_status end,
      likeness_rating = p_likeness_rating,
      responded_at = now()
  where id = p_proposal_id;

  if p_accept then
    select * into v_other from public.proposals
    where session_id = v_proposal.session_id and user_id = v_proposal.counterpart_id
    for update;
    if found and v_other.status = 'accepted'
       and not exists (
         select 1 from public.blocks b
         where (b.blocker_id = p_user_id and b.blocked_id = v_proposal.counterpart_id)
            or (b.blocker_id = v_proposal.counterpart_id and b.blocked_id = p_user_id)
       ) then
      select * into v_session from public.agent_sessions where id = v_proposal.session_id;
      insert into public.matches (user_a, user_b, session_id)
      values (v_session.user_a, v_session.user_b, v_session.id)
      on conflict (session_id) do nothing
      returning id into v_match_id;
      if v_match_id is null then
        select m.id into v_match_id from public.matches m where m.session_id = v_session.id;
      end if;
    end if;
  end if;

  return query
    select pr.status, v_match_id, pr.counterpart_id from public.proposals pr where pr.id = p_proposal_id;
end;
$$;

-- -----------------------------------------------------------------------------
-- 表示用：提案の相手（本人宛ての提案に限る）。年齢・居住地・人物像だけを返す
-- -----------------------------------------------------------------------------
-- 会話に使ったペルソナ（消えていれば、その人の有効なペルソナ）の趣味。表示用の関数から呼ぶ
create or replace function public.persona_interests(p_persona_id uuid, p_user_id uuid)
returns text[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select array(select jsonb_array_elements_text(ap.style->'interests'))
     from public.agent_personas ap
     where ap.id = p_persona_id and jsonb_typeof(ap.style->'interests') = 'array'),
    (select array(select jsonb_array_elements_text(ap.style->'interests'))
     from public.agent_personas ap
     where ap.user_id = p_user_id and ap.is_active and jsonb_typeof(ap.style->'interests') = 'array'),
    '{}'::text[]);
$$;

create or replace function public.get_proposal_counterpart(p_proposal_id uuid)
returns table (
  counterpart_id uuid,
  display_name text,
  age integer,
  prefecture text,
  persona_text text,
  my_side public.session_side,
  interests text[]
)
language sql
stable
security definer
set search_path = ''
as $$
  select p.counterpart_id,
         cp.display_name,
         case when cp.birth_date is null then null
              else extract(year from age((now() at time zone 'Asia/Tokyo')::date, cp.birth_date))::int end,
         cp.prefecture,
         coalesce(
           (select ap.persona_text from public.agent_personas ap
            where ap.id = case when s.user_a = p.counterpart_id then s.persona_a_id else s.persona_b_id end),
           (select ap.persona_text from public.agent_personas ap
            where ap.user_id = p.counterpart_id and ap.is_active)
         ),
         case when s.user_a = p.user_id then 'a'::public.session_side else 'b'::public.session_side end,
         public.persona_interests(
           case when s.user_a = p.counterpart_id then s.persona_a_id else s.persona_b_id end,
           p.counterpart_id)
  from public.proposals p
  join public.agent_sessions s on s.id = p.session_id
  join public.profiles cp on cp.user_id = p.counterpart_id
  where p.id = p_proposal_id
    and p.user_id = (select auth.uid());
$$;

-- -----------------------------------------------------------------------------
-- 表示用：自分のマッチの一覧（相手の名前、最後のメッセージ、未読数）
-- -----------------------------------------------------------------------------
create or replace function public.list_my_matches()
returns table (
  match_id uuid,
  counterpart_id uuid,
  counterpart_name text,
  status public.match_status,
  created_at timestamptz,
  last_message text,
  last_message_at timestamptz,
  unread_count integer
)
language sql
stable
security definer
set search_path = ''
as $$
  select m.id,
         case when m.user_a = (select auth.uid()) then m.user_b else m.user_a end,
         cp.display_name,
         m.status,
         m.created_at,
         lm.body,
         lm.created_at,
         (select count(*)::int from public.messages x
          where x.match_id = m.id
            and x.sender_id <> (select auth.uid())
            and x.created_at > coalesce(
              case when m.user_a = (select auth.uid()) then m.a_last_read_at else m.b_last_read_at end,
              '-infinity'::timestamptz))
  from public.matches m
  join public.profiles cp
    on cp.user_id = case when m.user_a = (select auth.uid()) then m.user_b else m.user_a end
  left join lateral (
    select body, created_at from public.messages x
    where x.match_id = m.id order by x.created_at desc limit 1
  ) lm on true
  where (select auth.uid()) in (m.user_a, m.user_b)
    and not exists (
      select 1 from public.blocks b
      where b.blocker_id = (select auth.uid())
        and b.blocked_id = case when m.user_a = (select auth.uid()) then m.user_b else m.user_a end
    )
  order by coalesce(lm.created_at, m.created_at) desc;
$$;

-- 表示用：マッチ1件（当事者に限る）
create or replace function public.get_match_detail(p_match_id uuid)
returns table (
  match_id uuid,
  counterpart_id uuid,
  counterpart_name text,
  status public.match_status,
  session_id uuid,
  created_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select m.id,
         case when m.user_a = (select auth.uid()) then m.user_b else m.user_a end,
         cp.display_name,
         m.status,
         m.session_id,
         m.created_at
  from public.matches m
  join public.profiles cp
    on cp.user_id = case when m.user_a = (select auth.uid()) then m.user_b else m.user_a end
  where m.id = p_match_id
    and (select auth.uid()) in (m.user_a, m.user_b);
$$;

-- 既読にする（当事者に限る）
create or replace function public.mark_match_read(p_match_id uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.matches
  set a_last_read_at = case when user_a = (select auth.uid()) then now() else a_last_read_at end,
      b_last_read_at = case when user_b = (select auth.uid()) then now() else b_last_read_at end
  where id = p_match_id
    and (select auth.uid()) in (user_a, user_b);
$$;

-- -----------------------------------------------------------------------------
-- 画面上部に出す未読の数（成立中のマッチだけ。終了したマッチの未読は数えない）
-- -----------------------------------------------------------------------------
create or replace function public.unread_message_count()
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select count(*)::int
  from public.matches m
  join public.messages x on x.match_id = m.id
  where (select auth.uid()) in (m.user_a, m.user_b)
    and m.status = 'active'
    and x.sender_id <> (select auth.uid())
    and x.created_at > coalesce(
      case when m.user_a = (select auth.uid()) then m.a_last_read_at else m.b_last_read_at end,
      '-infinity'::timestamptz);
$$;

-- -----------------------------------------------------------------------------
-- 自分宛ての提案の一覧（ホーム）。相手の回答は返さない（見送られたことが分からないように）
-- -----------------------------------------------------------------------------
create or replace function public.list_my_proposals()
returns table (
  proposal_id uuid,
  counterpart_id uuid,
  counterpart_name text,
  counterpart_age integer,
  counterpart_prefecture text,
  status public.proposal_status,
  expires_at timestamptz,
  created_at timestamptz,
  match_id uuid,
  match_status public.match_status,
  my_reasons jsonb,
  counterpart_interests text[]
)
language sql
stable
security definer
set search_path = ''
as $$
  select p.id,
         p.counterpart_id,
         cp.display_name,
         case when cp.birth_date is null then null
              else extract(year from age((now() at time zone 'Asia/Tokyo')::date, cp.birth_date))::int end,
         cp.prefecture,
         p.status,
         p.expires_at,
         p.created_at,
         (select m.id from public.matches m where m.session_id = p.session_id),
         (select m.status from public.matches m where m.session_id = p.session_id),
         (select j.reasons from public.agent_judgments j
          where j.session_id = p.session_id
            and j.side = case when s.user_a = p.user_id then 'a'::public.session_side else 'b'::public.session_side end),
         public.persona_interests(
           case when s.user_a = p.counterpart_id then s.persona_a_id else s.persona_b_id end,
           p.counterpart_id)
  from public.proposals p
  join public.agent_sessions s on s.id = p.session_id
  join public.profiles cp on cp.user_id = p.counterpart_id
  where p.user_id = (select auth.uid())
    -- 自分がブロックした相手は一覧に出さない
    and not exists (
      select 1 from public.blocks b
      where b.blocker_id = (select auth.uid()) and b.blocked_id = p.counterpart_id
    )
  order by p.created_at desc
  limit 50;
$$;

-- -----------------------------------------------------------------------------
-- 通報に付けるマッチは、通報者と相手の2人のものに限る（運営が読むメッセージの範囲を限るため）
-- -----------------------------------------------------------------------------
drop policy reports_insert_related on public.reports;
create policy reports_insert_related
  on public.reports for insert to authenticated
  with check (
    reporter_id = (select auth.uid())
    and (
      exists (
        select 1 from public.proposals p
        where p.user_id = (select auth.uid()) and p.counterpart_id = reports.reported_id
      )
      or exists (
        select 1 from public.matches m
        where (m.user_a = (select auth.uid()) and m.user_b = reports.reported_id)
           or (m.user_b = (select auth.uid()) and m.user_a = reports.reported_id)
      )
    )
    and (
      reports.match_id is null
      or exists (
        select 1 from public.matches m
        where m.id = reports.match_id
          and ((m.user_a = (select auth.uid()) and m.user_b = reports.reported_id)
            or (m.user_b = (select auth.uid()) and m.user_a = reports.reported_id))
      )
    )
  );
comment on policy reports_insert_related on public.reports is
  '提案かマッチで関わった相手を本人名義で通報。付けるマッチは2人のものに限る';

-- -----------------------------------------------------------------------------
-- ブロック（利用者）：提案かマッチで関わった相手だけ。成立中のマッチを終了し、
-- 未回答の提案を期限切れにし、まだ実行していない会話を取り消す
-- -----------------------------------------------------------------------------
create or replace function public.block_user(p_blocked_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if p_blocked_id is null or p_blocked_id = v_me then
    raise exception 'invalid counterpart' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.proposals p where p.user_id = v_me and p.counterpart_id = p_blocked_id
  ) and not exists (
    select 1 from public.matches m
    where (m.user_a = v_me and m.user_b = p_blocked_id) or (m.user_b = v_me and m.user_a = p_blocked_id)
  ) then
    raise exception 'counterpart not found' using errcode = 'P0002';
  end if;

  insert into public.blocks (blocker_id, blocked_id) values (v_me, p_blocked_id)
  on conflict do nothing;

  update public.matches
  set status = 'closed', closed_at = now()
  where status = 'active'
    and ((user_a = v_me and user_b = p_blocked_id) or (user_b = v_me and user_a = p_blocked_id));

  -- 相手にブロックが分からないよう、どちらの提案も「期限切れ」にする
  update public.proposals
  set status = 'expired'
  where status = 'pending'
    and ((user_id = v_me and counterpart_id = p_blocked_id)
      or (user_id = p_blocked_id and counterpart_id = v_me));

  delete from public.agent_sessions
  where status = 'queued'
    and least(user_a, user_b) = least(v_me, p_blocked_id)
    and greatest(user_a, user_b) = greatest(v_me, p_blocked_id);
end;
$$;

-- -----------------------------------------------------------------------------
-- 利用停止（運営）：status を banned にし、マッチを終了、提案を期限切れ、未実行の会話を取り消す
-- -----------------------------------------------------------------------------
create or replace function public.suspend_user(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.profiles set status = 'banned' where user_id = p_user_id and status <> 'deleted';
  if not found then
    raise exception 'profile not found' using errcode = 'P0002';
  end if;

  update public.matches
  set status = 'closed', closed_at = now()
  where status = 'active' and p_user_id in (user_a, user_b);

  update public.proposals
  set status = 'expired'
  where status = 'pending' and p_user_id in (user_id, counterpart_id);

  delete from public.agent_sessions
  where status = 'queued' and p_user_id in (user_a, user_b);
end;
$$;

-- -----------------------------------------------------------------------------
-- 管理画面：日次バッチの集計（日ごとの会話の数、提案とマッチ、トークン数）
-- -----------------------------------------------------------------------------
create or replace function public.batch_daily_summary(p_days integer default 14)
returns table (
  run_date date,
  queued bigint,
  running bigint,
  done bigint,
  failed bigint,
  proposal_pairs bigint,
  matches bigint,
  input_tokens bigint,
  output_tokens bigint,
  cache_write_tokens bigint,
  cache_read_tokens bigint,
  total_tokens bigint
)
language sql
stable
security definer
set search_path = ''
as $$
  select s.run_date,
         count(*) filter (where s.status = 'queued'),
         count(*) filter (where s.status = 'running'),
         count(*) filter (where s.status = 'done'),
         count(*) filter (where s.status = 'failed'),
         count(*) filter (where exists (select 1 from public.proposals p where p.session_id = s.id)),
         count(*) filter (where exists (select 1 from public.matches m where m.session_id = s.id)),
         coalesce(sum((s.token_usage->>'input_tokens')::numeric), 0)::bigint,
         coalesce(sum((s.token_usage->>'output_tokens')::numeric), 0)::bigint,
         coalesce(sum((s.token_usage->>'cache_creation_input_tokens')::numeric), 0)::bigint,
         coalesce(sum((s.token_usage->>'cache_read_input_tokens')::numeric), 0)::bigint,
         coalesce(sum((s.token_usage->>'total_tokens')::numeric), 0)::bigint
  from public.agent_sessions s
  where s.run_date > (now() at time zone 'Asia/Tokyo')::date - greatest(p_days, 1)
  group by s.run_date
  order by s.run_date desc;
$$;

-- -----------------------------------------------------------------------------
-- 実行権限
-- -----------------------------------------------------------------------------
revoke all on function public.list_matching_candidates() from public, anon, authenticated;
revoke all on function public.list_excluded_pairs() from public, anon, authenticated;
revoke all on function public.create_agent_sessions(jsonb) from public, anon, authenticated;
revoke all on function public.complete_agent_session(uuid, jsonb, jsonb, jsonb, boolean, integer) from public, anon, authenticated;
revoke all on function public.tokens_used_on(date) from public, anon, authenticated;
revoke all on function public.expire_proposals() from public, anon, authenticated;
revoke all on function public.respond_to_proposal(uuid, uuid, boolean, smallint) from public, anon, authenticated;
revoke all on function public.suspend_user(uuid) from public, anon, authenticated;
revoke all on function public.batch_daily_summary(integer) from public, anon, authenticated;
grant execute on function public.list_matching_candidates() to service_role;
grant execute on function public.list_excluded_pairs() to service_role;
grant execute on function public.create_agent_sessions(jsonb) to service_role;
grant execute on function public.complete_agent_session(uuid, jsonb, jsonb, jsonb, boolean, integer) to service_role;
grant execute on function public.tokens_used_on(date) to service_role;
grant execute on function public.expire_proposals() to service_role;
grant execute on function public.respond_to_proposal(uuid, uuid, boolean, smallint) to service_role;
grant execute on function public.suspend_user(uuid) to service_role;
grant execute on function public.batch_daily_summary(integer) to service_role;

revoke all on function public.get_proposal_counterpart(uuid) from public, anon;
revoke all on function public.list_my_proposals() from public, anon;
revoke all on function public.persona_interests(uuid, uuid) from public, anon, authenticated;
revoke all on function public.list_my_matches() from public, anon;
revoke all on function public.unread_message_count() from public, anon;
revoke all on function public.get_match_detail(uuid) from public, anon;
revoke all on function public.mark_match_read(uuid) from public, anon;
revoke all on function public.block_user(uuid) from public, anon;
grant execute on function public.get_proposal_counterpart(uuid) to authenticated, service_role;
grant execute on function public.list_my_proposals() to authenticated, service_role;
grant execute on function public.list_my_matches() to authenticated, service_role;
grant execute on function public.unread_message_count() to authenticated;
grant execute on function public.get_match_detail(uuid) to authenticated, service_role;
grant execute on function public.mark_match_read(uuid) to authenticated, service_role;
grant execute on function public.block_user(uuid) to authenticated;
