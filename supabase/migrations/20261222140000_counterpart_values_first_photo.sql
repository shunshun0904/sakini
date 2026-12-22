-- お相手のプロフィールに「大切にしていること」と「結婚についての考え」を出し、
-- 自分の写真の1枚目を選べるようにする（設計判断 243）

-- -----------------------------------------------------------------------------
-- お相手のプロフィール：戻り値に2つの列を足すため作り直す
-- 関係が終わった相手には、ほかの項目と同じく返さない（設計判断 236）
-- -----------------------------------------------------------------------------
drop function public.get_proposal_counterpart(uuid);
create function public.get_proposal_counterpart(p_proposal_id uuid)
returns TABLE(counterpart_id uuid, display_name text, age integer, prefecture text, persona_text text, my_side public.session_side, interests text[], talk_days integer, talk_next_at timestamp with time zone, priorities text[], marriage_intent text)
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
         end,
         -- 大切にしていることと、結婚についての考え（さがすの一覧と同じ、人物像の値。設計判断 243）
         case when v.visible and jsonb_typeof(st.style #> '{values,life_priorities}') = 'array'
              then array(select jsonb_array_elements_text(st.style #> '{values,life_priorities}'))
              else '{}'::text[] end,
         case when v.visible then st.style #>> '{values,marriage_intent}' end
  from public.proposals p
  join public.agent_sessions s on s.id = p.session_id
  join public.profiles cp on cp.user_id = p.counterpart_id
  cross join lateral (
    select private.can_view_counterpart(p.user_id, p.counterpart_id) as visible
  ) v
  -- 会話に使った版の人物像。版が残っていなければ、いまの人物像（紹介文と同じ順）
  left join lateral (
    select ap.style
    from public.agent_personas ap
    where ap.id = case when s.user_a = p.counterpart_id then s.persona_a_id else s.persona_b_id end
       or (ap.user_id = p.counterpart_id and ap.is_active)
    order by (ap.id is not distinct from
              case when s.user_a = p.counterpart_id then s.persona_a_id else s.persona_b_id end) desc
    limit 1
  ) st on true
  where p.id = p_proposal_id
    and p.user_id = (select auth.uid())
    and (p.opens_at is null or p.opens_at <= now());
$$;
comment on function public.get_proposal_counterpart(uuid) is
  '自分宛ての提案の相手（名前・年齢・住まい・紹介文・趣味・大切にしていること・結婚についての考え）と、自分の側・何晩話すか・次の発言が見える時刻。数晩の会話は、最初の発言が見えてから（設計判断 197・242・243）';
revoke all on function public.get_proposal_counterpart(uuid) from public, anon;
grant execute on function public.get_proposal_counterpart(uuid) to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 自分の写真の1枚目を選ぶ。選んだ写真を先頭にし、残りはいまの順に並べ直す
-- （1枚ずつ書き換えると、途中で失敗したときに並びが崩れるため、1つの文で行う）
-- -----------------------------------------------------------------------------
create function public.set_first_photo(p_photo_id uuid)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.photos where id = p_photo_id and user_id = (select auth.uid())
  ) then
    raise exception '写真が見つかりません' using errcode = 'P0002';
  end if;
  update public.photos ph
  set sort_order = o.position
  from (
    select x.id,
           (row_number() over (order by (x.id = p_photo_id) desc, x.sort_order, x.created_at, x.id) - 1)::smallint
             as position
    from public.photos x
    where x.user_id = (select auth.uid())
  ) o
  where ph.id = o.id and ph.sort_order <> o.position;
end;
$$;
comment on function public.set_first_photo(uuid) is
  '自分の写真の1枚目を選ぶ（選んだ写真を先頭にし、残りはいまの順のまま。本人の権限で動き、RLS が効く。設計判断 243）';
revoke all on function public.set_first_photo(uuid) from public, anon;
grant execute on function public.set_first_photo(uuid) to authenticated, service_role;
