-- =============================================================================
-- サキニ：利用状況の推移（Notion #11・設計判断 91）
--   運営の画面「概要」に、直近8週の推移を出す：週ごとの新規登録・年齢確認の完了・AIマッチング・本マッチング・
--   メッセージの開始・新しい有料会員と、その週の終わりの有料会員の数。
--   有料会員の数は今の状態（subscriptions）しか持っていないので、運営への通知のタスク（1時間ごと）が
--   その日の数を daily_counts に上書きして残す（その日の最後の値が残る）。
--   審査用アカウント（review_accounts）は数えない。週は月曜はじまり（日本時間）
-- =============================================================================

create table public.daily_counts (
  day date primary key,            -- 日本時間の日付
  paid_members integer not null,   -- 有料会員（定期購読が active・trialing・past_due。メッセージを送れる人と同じ）
  active_users integer not null,   -- 利用中で年齢確認済み
  recorded_at timestamptz not null default now()
);
comment on table public.daily_counts is
  '日ごとの利用状況の数。運営への通知のタスクが1時間ごとに上書きし、その日の最後の値が残る（設計判断 91）';

alter table public.daily_counts enable row level security;
revoke all on public.daily_counts from anon, authenticated;
grant select, insert, update on public.daily_counts to service_role;

-- -----------------------------------------------------------------------------
-- その日の数を残す（同じ日は上書き）
-- -----------------------------------------------------------------------------
create or replace function public.record_daily_counts(p_now timestamptz default now())
returns public.daily_counts
language sql
security definer
set search_path = ''
as $$
  insert into public.daily_counts as d (day, paid_members, active_users, recorded_at)
  select (p_now at time zone 'Asia/Tokyo')::date,
         (select count(*)::integer from public.subscriptions s
          where s.status in ('active', 'trialing', 'past_due')
            and s.user_id not in (select r.user_id from public.review_accounts r)),
         (select count(*)::integer from public.profiles p
          where p.status = 'active' and p.age_verified_at is not null
            and p.user_id not in (select r.user_id from public.review_accounts r)),
         p_now
  on conflict (day) do update
    set paid_members = excluded.paid_members,
        active_users = excluded.active_users,
        recorded_at = excluded.recorded_at
  returning d.*;
$$;

-- -----------------------------------------------------------------------------
-- 週ごとの推移（新しい週から順に。p_weeks は 1〜26）
-- -----------------------------------------------------------------------------
create or replace function public.admin_weekly_trends(
  p_weeks integer default 8,
  p_now timestamptz default now()
)
returns table (
  week_start date,
  registered integer,
  age_verified integer,
  ai_matches integer,
  matches integer,
  matches_messaged integer,
  new_paid integer,
  paid_members integer
)
language sql
stable
security definer
set search_path = ''
as $$
  with weeks as (
    select (date_trunc('week', p_now at time zone 'Asia/Tokyo') - make_interval(weeks => g))::date as week_start
    from generate_series(0, least(greatest(coalesce(p_weeks, 8), 1), 26) - 1) as g
  ),
  review as (
    select user_id from public.review_accounts
  ),
  -- 時刻を日本時間の日付にしてから、週に分ける
  new_profiles as (
    select (p.created_at at time zone 'Asia/Tokyo')::date as day
    from public.profiles p
    where p.user_id not in (select user_id from review)
  ),
  verified as (
    select (p.age_verified_at at time zone 'Asia/Tokyo')::date as day
    from public.profiles p
    where p.age_verified_at is not null
      and p.user_id not in (select user_id from review)
  ),
  -- AIマッチングは組（会話）ごとに1つと数える（提案は2人に1件ずつできる）
  ai as (
    select (min(pr.created_at) at time zone 'Asia/Tokyo')::date as day
    from public.proposals pr
    where pr.user_id not in (select user_id from review)
      and pr.counterpart_id not in (select user_id from review)
    group by pr.session_id
  ),
  matched as (
    select (m.created_at at time zone 'Asia/Tokyo')::date as day,
           exists (select 1 from public.messages x where x.match_id = m.id) as messaged
    from public.matches m
    where m.user_a not in (select user_id from review)
      and m.user_b not in (select user_id from review)
  ),
  paid as (
    select (s.created_at at time zone 'Asia/Tokyo')::date as day
    from public.subscriptions s
    where s.user_id not in (select user_id from review)
  )
  select
    w.week_start,
    (select count(*)::integer from new_profiles x where x.day >= w.week_start and x.day < w.week_start + 7),
    (select count(*)::integer from verified x where x.day >= w.week_start and x.day < w.week_start + 7),
    (select count(*)::integer from ai x where x.day >= w.week_start and x.day < w.week_start + 7),
    (select count(*)::integer from matched x where x.day >= w.week_start and x.day < w.week_start + 7),
    (select count(*)::integer from matched x
     where x.day >= w.week_start and x.day < w.week_start + 7 and x.messaged),
    (select count(*)::integer from paid x where x.day >= w.week_start and x.day < w.week_start + 7),
    -- その週の最後に残した数（残っていない週は null）
    (select d.paid_members from public.daily_counts d
     where d.day >= w.week_start and d.day < w.week_start + 7
     order by d.day desc limit 1)
  from weeks w
  order by w.week_start desc;
$$;

revoke all on function public.record_daily_counts(timestamptz) from public, anon, authenticated;
revoke all on function public.admin_weekly_trends(integer, timestamptz) from public, anon, authenticated;
grant execute on function public.record_daily_counts(timestamptz) to service_role;
grant execute on function public.admin_weekly_trends(integer, timestamptz) to service_role;
