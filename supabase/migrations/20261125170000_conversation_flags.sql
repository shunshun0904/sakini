-- =============================================================================
-- サキニ：AIどうしの会話の不適切な内容（Notion #40・設計判断 101）
--   判定の AI（判定の指示 v3）が、相手の AI の発言から、会話に出るべきでない内容
--   （勧誘・差別・性的な内容・攻撃的な言い方・18歳未満の疑い）を見つけたら、日次バッチが会話とともに残す。
--   その AI の本人（発言した側の利用者）に結び付け、運営の画面「会話の不適切な内容」で確かめる。
--   見つかった会話からは提案を作らない（判定のコードの規則で NG にする。ワーカーの finalize_judgment）。
--   連絡先と AI への指示の書き込みは、これまでどおり正規表現で見つけて会話ごと破棄する（safety.py）。
--   利用者からは読めない（運営の画面がサービスロールで読む）
-- =============================================================================

create type public.conversation_flag_category as enum (
  'solicitation',   -- 勧誘・売り込み（投資・副業・ネットワークビジネス・宗教・ほかのサービス・お金の話）
  'discrimination', -- 差別（性別・国籍・出身・障害・病気・性的指向などで人をおとしめる）
  'sexual',         -- 性的な内容
  'harassment',     -- 攻撃的な言い方（見下す・責める・脅す・しつこく迫る）
  'minor'           -- 18歳未満の疑い
);

create table public.conversation_flags (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.agent_sessions (id) on delete cascade,
  -- 発言した側の AI の本人（判定した側の相手）
  flagged_user_id uuid not null references public.profiles (user_id) on delete cascade,
  speaker public.session_side not null,
  category public.conversation_flag_category not null,
  -- 該当する発言の抜き書き（判定の AI が書き写したもの）
  excerpt text not null check (char_length(excerpt) between 1 and 200),
  status public.report_status not null default 'open',
  resolved_by uuid references auth.users (id) on delete set null,
  resolved_at timestamptz,
  created_at timestamptz not null default now()
);
comment on table public.conversation_flags is
  '判定の AI が見つけた、AIどうしの会話の不適切な内容（設計判断 101。参照と対応は運営者だけ）';

create index conversation_flags_status_idx on public.conversation_flags (status, created_at desc);
create index conversation_flags_session_idx on public.conversation_flags (session_id);
create index conversation_flags_user_idx on public.conversation_flags (flagged_user_id);

alter table public.conversation_flags enable row level security;
revoke all on public.conversation_flags from anon, authenticated;

-- -----------------------------------------------------------------------------
-- 日次バッチ：会話の結果を保存し、双方 OK なら両者への提案を作る（1トランザクション）。
-- 前の版（20261125100000_proposal_compatibility.sql）に、判定の AI が見つけた不適切な内容を残すのを足した。
-- p_judgments の各判定の concerns（[{category, excerpt}]）は、その判定から見た相手の AI の発言について。
-- 知らない種類と空の抜き書きは残さない（ワーカーの版が新しくても、会話の保存は止めない）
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

  -- 判定の AI が見つけた不適切な内容（設計判断 101）。発言した側（判定した側の相手）に結び付ける
  delete from public.conversation_flags where session_id = p_session_id;
  insert into public.conversation_flags (session_id, flagged_user_id, speaker, category, excerpt)
  select p_session_id,
         case when j->>'side' = 'a' then v_session.user_b else v_session.user_a end,
         (case when j->>'side' = 'a' then 'b' else 'a' end)::public.session_side,
         (c->>'category')::public.conversation_flag_category,
         left(btrim(c->>'excerpt'), 200)
  from jsonb_array_elements(p_judgments) as j
  cross join lateral jsonb_array_elements(
    case when jsonb_typeof(j->'concerns') = 'array' then j->'concerns' else '[]'::jsonb end
  ) as c
  where j->>'side' in ('a', 'b')
    and jsonb_typeof(c) = 'object'
    and c->>'category' = any (enum_range(null::public.conversation_flag_category)::text[])
    and coalesce(btrim(c->>'excerpt'), '') <> '';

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
