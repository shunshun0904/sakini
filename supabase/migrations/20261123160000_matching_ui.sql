-- マッチングアプリの画面に合わせた表示用の関数の追加と変更（20261123140000_matching.sql の続き）
--   * お相手のカードとプロフィールに趣味を出す（persona_interests、get_proposal_counterpart）
--   * お相手の一覧に、自分側の判定の理由・相手の趣味・マッチングの状態を出し、ブロックした相手を出さない
--   * メッセージの一覧からブロックした相手を外す（ブロックされた側には「終了」として残る）
--   * 画面下のタブに出す未読の数（unread_message_count）

-- -----------------------------------------------------------------------------
-- 会話に使ったペルソナ（消えていれば、その人の有効なペルソナ）の趣味。表示用の関数から呼ぶ
-- -----------------------------------------------------------------------------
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
revoke all on function public.persona_interests(uuid, uuid) from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 自分宛ての提案の相手（プロフィール）：戻り値に趣味を足すため作り直す
-- -----------------------------------------------------------------------------
drop function public.get_proposal_counterpart(uuid);
create function public.get_proposal_counterpart(p_proposal_id uuid)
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
revoke all on function public.get_proposal_counterpart(uuid) from public, anon;
grant execute on function public.get_proposal_counterpart(uuid) to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 自分宛ての提案の一覧：戻り値を足すため作り直す。相手の回答は返さない（見送られたことが分からないように）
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
revoke all on function public.list_my_proposals() from public, anon;
grant execute on function public.list_my_proposals() to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 自分のマッチの一覧：自分がブロックした相手のマッチは出さない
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

-- -----------------------------------------------------------------------------
-- 画面下のタブに出す未読の数（成立中のマッチだけ。終了したマッチの未読は数えない）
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
revoke all on function public.unread_message_count() from public, anon;
grant execute on function public.unread_message_count() to authenticated;
