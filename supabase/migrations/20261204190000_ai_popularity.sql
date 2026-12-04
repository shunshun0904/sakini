-- =============================================================================
-- AIのモテと本人のモテ（#231 の4つめ。設計判断 193）
--   AIとの会話（設計判断 190）で、人が提案のお相手の AI と話せるようになった。そこで利用者ごとに、
--   「AIのモテ」（AI と話した人の反応）と「本人のモテ」（本人への反応）を数え、運営が見比べる。
--   ・2つの軸は運営だけが見る（運営の画面の散布図と差の大きい人。admin_ai_popularity は service_role だけが呼べる）。
--     本人には前向きな数（この1週間で、あなたのAIと話した人の数）だけを出す（オーナーの判断。2026-12-04）
--   ・AIのモテ：AI と話した人（返事が1つ以上済んだ会話。運営が確かめる質問だけの会話は数えない）、
--     そのうち「楽しかった」を押した人、話したあとに提案へ返事をした人と「いいね」した人
--   ・本人のモテ：届いた提案（お相手が、本人に会ってみたいかを決めたもの）で返事が済んだ数と「いいね」された数、
--     さがすで選ばれた人数、本マッチングの数と、そのうちお相手から3通以上届いた数
--   ・あわせて、本人が付けた本人らしさ（いいねの前に付ける5段階）の平均を返す（AIの盛りすぎを見るため）
--   ・審査用のアカウントと挙動テストの架空の利用者（review_accounts）は数えない（設計判断 76）
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 本人の前向きな数：この p_days 日（既定7日）で、自分の AI と話した人の数（ホームに出す）
--   持ち主が提案の画面で読める会話だけを数える（返事が済み、運営が確かめる質問ではないもの。
--   ai_chat_turns_select_participant と同じ）。どちらかがブロックした相手は数えない
-- -----------------------------------------------------------------------------
create function public.my_ai_chat_talker_count(p_days integer default 7)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select count(distinct c.talker_id)::int
  from public.ai_chats c
  where c.owner_id = (select auth.uid())
    and exists (
      select 1 from public.ai_chat_turns t
      where t.chat_id = c.id
        and t.answered_at is not null
        and not t.hidden_from_owner
        and t.answered_at >= now() - make_interval(days => least(greatest(coalesce(p_days, 7), 1), 30))
    )
    and not exists (
      select 1 from public.blocks b
      where (b.blocker_id = c.owner_id and b.blocked_id = c.talker_id)
         or (b.blocker_id = c.talker_id and b.blocked_id = c.owner_id)
    );
$$;
comment on function public.my_ai_chat_talker_count(integer) is
  '本人の AI と、この p_days 日（1〜30。既定7日）に話した人の数（ホームに出す前向きな数。設計判断 193）。持ち主が読める会話だけを数える';
revoke all on function public.my_ai_chat_talker_count(integer) from public, anon;
grant execute on function public.my_ai_chat_talker_count(integer) to authenticated;

-- -----------------------------------------------------------------------------
-- 運営：利用者ごとの AIのモテと本人のモテ（直近 p_days 日。7〜365日、既定90日）
--   どちらかの軸に1件以上ある人だけを返す（AI と話した人がいる、または届いた提案に返事が済んだ）。
--   散布図の点と表に名前を出すため、表示名も返す（運営だけが見る）。
--   割合・平均・差の大きい人は、運営の画面（apps/web/src/lib/ai-popularity.ts）で計算する
-- -----------------------------------------------------------------------------
create function public.admin_ai_popularity(
  p_days integer default 90,
  p_now timestamptz default now()
)
returns table (
  user_id uuid,
  display_name text,
  ai_talkers integer,
  ai_enjoyed integer,
  ai_decided integer,
  ai_liked integer,
  received_decided integer,
  received_liked integer,
  picked integer,
  matches integer,
  matches_continued integer,
  likeness_avg numeric
)
language sql
stable
security definer
set search_path = ''
as $$
  with since as (
    select p_now - make_interval(days => least(greatest(coalesce(p_days, 90), 7), 365)) as at
  ),
  review as (
    select ra.user_id from public.review_accounts ra
  ),
  -- AI と話した会話（期間の中に返事が済み、持ち主に見せない質問だけではないもの）と、話す人の提案の返事
  chats as (
    select c.owner_id, c.talker_id, c.enjoyed_at, pr.status as talker_status
    from public.ai_chats c
    join public.proposals pr on pr.id = c.proposal_id
    where c.owner_id not in (select r.user_id from review r)
      and c.talker_id not in (select r.user_id from review r)
      and exists (
        select 1 from public.ai_chat_turns t
        where t.chat_id = c.id
          and t.answered_at is not null
          and not t.hidden_from_owner
          and t.answered_at >= (select s.at from since s)
          and t.answered_at <= p_now
      )
  ),
  ai as (
    select ch.owner_id as user_id,
           count(distinct ch.talker_id)::int as ai_talkers,
           count(distinct ch.talker_id) filter (where ch.enjoyed_at is not null)::int as ai_enjoyed,
           count(distinct ch.talker_id)
             filter (where ch.talker_status in ('accepted', 'declined'))::int as ai_decided,
           count(distinct ch.talker_id) filter (where ch.talker_status = 'accepted')::int as ai_liked
    from chats ch
    group by ch.owner_id
  ),
  -- 届いた提案：お相手（user_id）が、本人（counterpart_id）に会ってみたいかを決めたもの
  received as (
    select pr.counterpart_id as user_id,
           count(*)::int as received_decided,
           count(*) filter (where pr.status = 'accepted')::int as received_liked
    from public.proposals pr
    where pr.status in ('accepted', 'declined')
      and pr.responded_at >= (select s.at from since s)
      and pr.responded_at <= p_now
      and pr.user_id not in (select r.user_id from review r)
      and pr.counterpart_id not in (select r.user_id from review r)
    group by pr.counterpart_id
  ),
  -- さがすで選ばれた人数（同じ人が何度選んでも1人）
  picked as (
    select pk.target_id as user_id, count(distinct pk.picker_id)::int as picked
    from public.picks pk
    where pk.created_at >= (select s.at from since s)
      and pk.created_at <= p_now
      and pk.picker_id not in (select r.user_id from review r)
      and pk.target_id not in (select r.user_id from review r)
    group by pk.target_id
  ),
  -- 本マッチング（2人それぞれの側から見る）と、お相手から届いたメッセージの数
  match_sides as (
    select m.id as match_id, m.user_a as user_id, m.user_b as partner_id
    from public.matches m
    where m.created_at >= (select s.at from since s) and m.created_at <= p_now
    union all
    select m.id, m.user_b, m.user_a
    from public.matches m
    where m.created_at >= (select s.at from since s) and m.created_at <= p_now
  ),
  matched as (
    select ms.user_id,
           count(*)::int as matches,
           count(*) filter (
             where (select count(*) from public.messages x
                    where x.match_id = ms.match_id and x.sender_id = ms.partner_id) >= 3
           )::int as matches_continued
    from match_sides ms
    where ms.user_id not in (select r.user_id from review r)
      and ms.partner_id not in (select r.user_id from review r)
    group by ms.user_id
  ),
  -- 本人が付けた本人らしさ（自分の AI が自分らしかったか。いいねの前に付ける）
  likeness as (
    select pr.user_id, round(avg(pr.likeness_rating), 2) as likeness_avg
    from public.proposals pr
    where pr.likeness_rating is not null
      and pr.responded_at >= (select s.at from since s)
      and pr.responded_at <= p_now
    group by pr.user_id
  ),
  people as (
    select a.user_id from ai a
    union
    select rc.user_id from received rc
  )
  select p.user_id,
         pf.display_name,
         coalesce(a.ai_talkers, 0),
         coalesce(a.ai_enjoyed, 0),
         coalesce(a.ai_decided, 0),
         coalesce(a.ai_liked, 0),
         coalesce(rc.received_decided, 0),
         coalesce(rc.received_liked, 0),
         coalesce(pk.picked, 0),
         coalesce(mt.matches, 0),
         coalesce(mt.matches_continued, 0),
         lk.likeness_avg
  from people p
  left join public.profiles pf on pf.user_id = p.user_id
  left join ai a on a.user_id = p.user_id
  left join received rc on rc.user_id = p.user_id
  left join picked pk on pk.user_id = p.user_id
  left join matched mt on mt.user_id = p.user_id
  left join likeness lk on lk.user_id = p.user_id
  order by p.user_id;
$$;
comment on function public.admin_ai_popularity(integer, timestamptz) is
  '運営：利用者ごとの AIのモテ（AI と話した人・楽しかった・話したあとのいいね）と本人のモテ（届いた提案のいいね・さがすで選ばれた・本マッチングのあとお相手から3通以上）。直近 p_days 日（7〜365）。審査用と挙動テストの利用者は数えない（設計判断 193）';
revoke all on function public.admin_ai_popularity(integer, timestamptz) from public, anon, authenticated;
grant execute on function public.admin_ai_popularity(integer, timestamptz) to service_role;
