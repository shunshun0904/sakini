-- =============================================================================
-- サキニ：相性の％表示（Notion #70・設計判断 90）
--   提案を作るときに、2人の AI の判定の点数の平均を proposals.compatibility に残し、
--   お相手の紹介に「相性 ○%」で出す（AIどうしの会話からの目安）。
--   利用者に見せるのは平均だけにする。判定ごとの点数（agent_judgments.score）は利用者から読めないようにする
--   （自分の側の点数と平均から、お相手の AI の点数が分かってしまうため）。
-- =============================================================================

alter table public.proposals
  add column compatibility numeric(4, 3) check (compatibility between 0 and 1);
comment on column public.proposals.compatibility is
  '相性の目安（2人の AI の判定の点数の平均。0〜1）。提案を作るときに入れる。画面では％で出す';

-- これまでの提案にも入れる
update public.proposals p
set compatibility = s.score
from (
  select session_id, round(avg(score), 3) as score
  from public.agent_judgments
  group by session_id
) s
where s.session_id = p.session_id
  and p.compatibility is null;

-- -----------------------------------------------------------------------------
-- 日次バッチ：会話の結果を保存し、双方 OK なら両者への提案を作る（1トランザクション）。
-- 前の版（20261123140000_matching.sql）に、提案の相性（判定の点数の平均）を足した
-- -----------------------------------------------------------------------------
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
  v_compatibility numeric;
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

  -- 相性の目安：2人の AI の判定の点数の平均（判定がなければ null）
  select round(avg((j->>'score')::numeric), 3) into v_compatibility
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
      insert into public.proposals as pr (session_id, user_id, counterpart_id, expires_at, compatibility)
      values
        (p_session_id, v_session.user_a, v_session.user_b, now() + make_interval(hours => p_ttl_hours),
         v_compatibility),
        (p_session_id, v_session.user_b, v_session.user_a, now() + make_interval(hours => p_ttl_hours),
         v_compatibility)
      on conflict (session_id, user_id) do nothing
      returning pr.id, pr.user_id, pr.counterpart_id;
  end if;
end;
$$;

revoke all on function public.complete_agent_session(uuid, jsonb, jsonb, jsonb, boolean, integer)
  from public, anon, authenticated;
grant execute on function public.complete_agent_session(uuid, jsonb, jsonb, jsonb, boolean, integer)
  to service_role;

-- -----------------------------------------------------------------------------
-- 自分宛ての提案の一覧（前の版は 20261123160000_matching_ui.sql）。最後の列に相性を足した
-- -----------------------------------------------------------------------------
drop function public.list_my_proposals();
create function public.list_my_proposals()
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
  counterpart_interests text[],
  compatibility numeric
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
           p.counterpart_id),
         p.compatibility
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
revoke all on function public.list_my_proposals() from public, anon;
grant execute on function public.list_my_proposals() to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 判定の点数は、利用者からは読めないようにする（理由と結果は今までどおり自分の側だけ読める。
-- RLS の agent_judgments_select_own_side はそのまま）。運営の画面は service role で読む
-- -----------------------------------------------------------------------------
revoke select on public.agent_judgments from authenticated;
grant select (session_id, side, decision, reasons, created_at) on public.agent_judgments to authenticated;
