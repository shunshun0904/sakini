-- =============================================================================
-- お相手の写真とプロフィールを見せる範囲と、審査した写真の守り（設計判断 236）
--   1. お相手の写真・年齢・都道府県・人物像は、関係が続いている間だけ見せる
--      （ブロック・本マッチングの終了・利用停止・退会のあとは、どれも同じように見えなくなる）
--   2. 写真として登録した画像は、登録を消すまで、本人も消したり置き直したりできない
--      （承認のあとで、審査していない画像にすり替えられないように）
--   3. 利用停止にしたら、すべての端末のログインを切る
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. 関係が続いているか。返事待ち・いいねした提案か、続いている本マッチングがあり、どちらの側のブロックもなく、
--    どちらも利用停止・退会でないこと。
--    ブロックされたことは、本人（ブロックされた側）には読めない表なので、security definer で調べる。
--    API から直接呼べると、相手にブロックされたかを調べられるため、private に置く（PostgREST には出ない）
-- -----------------------------------------------------------------------------
create function private.can_view_counterpart(p_viewer uuid, p_target uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (
      exists (
        select 1 from public.matches m
        where m.status = 'active'
          and ((m.user_a = p_viewer and m.user_b = p_target)
            or (m.user_b = p_viewer and m.user_a = p_target))
      )
      or exists (
        select 1 from public.proposals pr
        where pr.user_id = p_viewer
          and pr.counterpart_id = p_target
          and pr.status in ('pending', 'accepted')
          and (pr.opens_at is null or pr.opens_at <= now())
          -- いいねした提案は、本マッチングを終えたあとも accepted のまま残る
          and not exists (
            select 1 from public.matches m where m.session_id = pr.session_id and m.status = 'closed'
          )
      )
    )
    and not exists (
      select 1 from public.blocks b
      where (b.blocker_id = p_viewer and b.blocked_id = p_target)
         or (b.blocker_id = p_target and b.blocked_id = p_viewer)
    )
    and not exists (
      select 1 from public.profiles p
      where p.user_id in (p_viewer, p_target) and p.status in ('banned', 'deleted')
    );
$$;
comment on function private.can_view_counterpart(uuid, uuid) is
  'お相手の写真とプロフィールを見てよいか（関係が続いていて、ブロック・利用停止・退会がない）。設計判断 236';
revoke all on function private.can_view_counterpart(uuid, uuid) from public, anon;
-- 写真の RLS から、ログインした人として呼ぶ（private の使用権はないので、名前を指定して直接は呼べない）
grant execute on function private.can_view_counterpart(uuid, uuid) to authenticated, service_role;

alter policy photos_select_own_or_counterpart on public.photos
  using (
    user_id = (select auth.uid())
    or (
      review_status = 'approved'
      and private.can_view_counterpart((select auth.uid()), user_id)
    )
  );
comment on policy photos_select_own_or_counterpart on public.photos is
  '本人の写真と、関係が続いているお相手の承認済み写真を参照（ブロック・終了・利用停止のあとは見えない）';

-- 詳細と一覧：関係が終わったら、年齢・都道府県・人物像・趣味（一覧は距離の目安も）を返さない（名前と、AI どうしの会話は残る）。
-- 期限切れ・見送りも同じ扱いにして、ブロックされたことが表示の違いから分からないようにする
create or replace function public.get_proposal_counterpart(p_proposal_id uuid)
returns TABLE(counterpart_id uuid, display_name text, age integer, prefecture text, persona_text text, my_side public.session_side, interests text[], talk_days integer)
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
         case when p.opens_at is not null then s.talk_days::int end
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

create or replace function public.list_my_proposals()
returns TABLE(proposal_id uuid, counterpart_id uuid, counterpart_name text, counterpart_age integer, counterpart_prefecture text, status public.proposal_status, expires_at timestamp with time zone, created_at timestamp with time zone, match_id uuid, match_status public.match_status, my_reasons jsonb, counterpart_interests text[], compatibility numeric, distance_band public.distance_band, likes_from timestamp with time zone, talk_ends_at timestamp with time zone, talk_day integer, talk_days integer, talk_status text)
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
              else 'talking' end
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

-- -----------------------------------------------------------------------------
-- 2. 写真の画像：photos に登録がある間は、本人も画像を消せず、同じ場所に置けない。
--    画面とアプリは、もともと photos の行を消してから画像を消している（順番は変わらない）。
--    審査のときのメタデータの削除と、退会の後片付けは、service role なので変わらない
-- -----------------------------------------------------------------------------
alter policy photo_objects_insert_own_folder on storage.objects
  with check (
    bucket_id = 'photos'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and not exists (select 1 from public.photos p where p.storage_path = objects.name)
  );

alter policy photo_objects_delete_own_folder on storage.objects
  using (
    bucket_id = 'photos'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and not exists (select 1 from public.photos p where p.storage_path = objects.name)
  );

-- -----------------------------------------------------------------------------
-- 3. 利用停止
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

  -- すべての端末のログインを切る（入り直しても、利用停止の案内だけが出る）
  delete from auth.sessions where user_id = p_user_id;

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
