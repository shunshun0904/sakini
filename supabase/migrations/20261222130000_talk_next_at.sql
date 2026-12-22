-- AI どうしの数晩の会話で、次の発言が届くころを画面に出す（設計判断 242）。
-- 発言が見える時刻（agent_messages.visible_at）は日次バッチが先に決めてあり、本人は RLS でまだ見えない発言を読めない。
-- 「次は20時ごろ」と出せるように、次の発言の時刻だけを、一覧と詳細の関数の後ろに足す（発言の中身・残りの数は返さない）。
-- 返す列が増えるので、作り直す（中身は 20261222090000_counterpart_visibility.sql と同じ）

drop function public.get_proposal_counterpart(uuid);
create function public.get_proposal_counterpart(p_proposal_id uuid)
returns TABLE(counterpart_id uuid, display_name text, age integer, prefecture text, persona_text text, my_side public.session_side, interests text[], talk_days integer, talk_next_at timestamp with time zone)
language sql
stable
security definer
set search_path = ''
as $$
  select p.counterpart_id,
         cp.display_name,
         case when cp.birth_date is null or not v.visible then null
              else extract(year from age((now() at time zone 'Asia/Tokyo')::date, cp.birth_date))::int end,
         case when v.visible then cp.prefecture end,
         case when v.visible then coalesce(
           (select ap.persona_text from public.agent_personas ap
            where ap.id = case when s.user_a = p.counterpart_id then s.persona_a_id else s.persona_b_id end),
           (select ap.persona_text from public.agent_personas ap
            where ap.user_id = p.counterpart_id and ap.is_active)
         ) end,
         case when s.user_a = p.user_id then 'a'::public.session_side else 'b'::public.session_side end,
         case when v.visible then public.persona_interests(
           case when s.user_a = p.counterpart_id then s.persona_a_id else s.persona_b_id end,
           p.counterpart_id) else '{}'::text[] end,
         case when p.opens_at is not null then s.talk_days::int end,
         -- 途中の会話の、次の発言が見える時刻（まだ見えていない発言の、いちばん早いもの）
         case when p.opens_at is not null then
           (select min(m.visible_at) from public.agent_messages m
            where m.session_id = p.session_id and m.visible_at > now())
         end
  from public.proposals p
  join public.agent_sessions s on s.id = p.session_id
  join public.profiles cp on cp.user_id = p.counterpart_id
  cross join lateral (
    select private.can_view_counterpart(p.user_id, p.counterpart_id) as visible
  ) v
  where p.id = p_proposal_id
    and p.user_id = (select auth.uid())
    and (p.opens_at is null or p.opens_at <= now());
$$;
comment on function public.get_proposal_counterpart(uuid) is
  '自分宛ての提案の相手（名前・年齢・住まい・紹介文・趣味）と、自分の側・何晩話すか・次の発言が見える時刻。数晩の会話は、最初の発言が見えてから（設計判断 197・242）';
revoke all on function public.get_proposal_counterpart(uuid) from public, anon;
grant execute on function public.get_proposal_counterpart(uuid) to authenticated, service_role;

drop function public.list_my_proposals();
create function public.list_my_proposals()
returns TABLE(proposal_id uuid, counterpart_id uuid, counterpart_name text, counterpart_age integer, counterpart_prefecture text, status public.proposal_status, expires_at timestamp with time zone, created_at timestamp with time zone, match_id uuid, match_status public.match_status, my_reasons jsonb, counterpart_interests text[], compatibility numeric, distance_band public.distance_band, likes_from timestamp with time zone, talk_ends_at timestamp with time zone, talk_day integer, talk_days integer, talk_status text, talk_next_at timestamp with time zone)
language sql
stable
security definer
set search_path = ''
as $$
  select p.id,
         p.counterpart_id,
         cp.display_name,
         case when cp.birth_date is null or not v.visible then null
              else extract(year from age((now() at time zone 'Asia/Tokyo')::date, cp.birth_date))::int end,
         case when v.visible then cp.prefecture end,
         p.status,
         p.expires_at,
         coalesce(p.opens_at, p.created_at),
         (select m.id from public.matches m where m.session_id = p.session_id),
         (select m.status from public.matches m where m.session_id = p.session_id),
         (select j.reasons from public.agent_judgments j
          where j.session_id = p.session_id
            and j.side = case when s.user_a = p.user_id then 'a'::public.session_side else 'b'::public.session_side end
            and j.visible_at <= now()),
         case when v.visible then public.persona_interests(
           case when s.user_a = p.counterpart_id then s.persona_a_id else s.persona_b_id end,
           p.counterpart_id) else '{}'::text[] end,
         case when p.opens_at is null or p.talk_ends_at <= now() then p.compatibility end,
         case when v.visible then p.distance_band end,
         p.likes_from,
         case when p.talk_ends_at <= now() then p.talk_ends_at end,
         case when p.opens_at is not null then
           (select max(m.day)::int from public.agent_messages m
            where m.session_id = p.session_id and m.visible_at <= now())
         end,
         case when p.opens_at is not null then s.talk_days::int end,
         case when p.opens_at is null then 'legacy'
              when p.talk_ends_at <= now() then 'ended'
              else 'talking' end,
         -- 途中の会話の、次の発言が見える時刻（まだ見えていない発言の、いちばん早いもの）
         case when p.opens_at is not null then
           (select min(m.visible_at) from public.agent_messages m
            where m.session_id = p.session_id and m.visible_at > now())
         end
  from public.proposals p
  join public.agent_sessions s on s.id = p.session_id
  join public.profiles cp on cp.user_id = p.counterpart_id
  cross join lateral (
    select private.can_view_counterpart(p.user_id, p.counterpart_id) as visible
  ) v
  where p.user_id = (select auth.uid())
    and (p.opens_at is null or p.opens_at <= now())
    -- 自分がブロックした相手は一覧に出さない
    and not exists (
      select 1 from public.blocks b
      where b.blocker_id = (select auth.uid()) and b.blocked_id = p.counterpart_id
    )
  order by coalesce(p.opens_at, p.created_at) desc
  limit 50;
$$;
comment on function public.list_my_proposals() is
  '自分宛ての提案（AIマッチング）の一覧（新しい順に50件）。数晩の会話は、最初の発言が見えてから出し、AIの感想と相性の目安は会話が終わってから。途中の会話は、次の発言が見える時刻も返す（設計判断 197・242）';
revoke all on function public.list_my_proposals() from public, anon;
grant execute on function public.list_my_proposals() to authenticated, service_role;
