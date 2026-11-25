-- =============================================================================
-- サキニ：判定と紹介の偏りの確認（Notion #42・設計判断 95）
--   性別・年代・都道府県の組ごとに、直近 p_days 日の
--     ・判定された数と OK の数・点数の合計（その人が、お相手の AI に判定された側のもの）
--     ・利用中の人の数（年齢確認済み）と、届いた紹介（提案）の数
--   を返す。運営の画面「判定の偏り」が、性別・年代・地方ごとにまとめて、全体との差を見る。
--   審査用アカウント（review_accounts）が関わる会話と紹介は、どちらの側でも数えない。年代は今日の年齢で分ける
-- =============================================================================

create or replace function public.admin_judgment_bias(
  p_days integer default 30,
  p_now timestamptz default now()
)
returns table (
  gender text,
  age_band text,
  prefecture text,
  judged integer,
  judged_ok integer,
  score_sum numeric,
  members integer,
  proposals integer
)
language sql
stable
security definer
set search_path = ''
as $$
  with params as (
    select p_now - make_interval(days => least(greatest(coalesce(p_days, 30), 1), 365)) as since,
           (p_now at time zone 'Asia/Tokyo')::date as today
  ),
  people as (
    select p.user_id,
           coalesce(p.gender::text, 'unknown') as gender,
           case
             when p.birth_date is null then 'unknown'
             when extract(year from age(pa.today, p.birth_date)) < 25 then '18-24'
             when extract(year from age(pa.today, p.birth_date)) < 30 then '25-29'
             when extract(year from age(pa.today, p.birth_date)) < 35 then '30-34'
             when extract(year from age(pa.today, p.birth_date)) < 40 then '35-39'
             when extract(year from age(pa.today, p.birth_date)) < 45 then '40-44'
             else '45+'
           end as age_band,
           coalesce(p.prefecture, 'unknown') as prefecture,
           (p.status = 'active' and p.age_verified_at is not null) as member
    from public.profiles p
    cross join params pa
    where p.user_id not in (select r.user_id from public.review_accounts r)
  ),
  -- 判定された側（a の側の判定は、b の人を判定したもの）
  judged as (
    select pe.gender, pe.age_band, pe.prefecture,
           count(*)::integer as judged,
           (count(*) filter (where j.decision = 'ok'))::integer as judged_ok,
           sum(j.score) as score_sum
    from public.agent_judgments j
    join public.agent_sessions s on s.id = j.session_id
    join people pe on pe.user_id = case when j.side = 'a' then s.user_b else s.user_a end
    cross join params pa
    where s.created_at >= pa.since and s.created_at < p_now
      and s.user_a not in (select r.user_id from public.review_accounts r)
      and s.user_b not in (select r.user_id from public.review_accounts r)
    group by pe.gender, pe.age_band, pe.prefecture
  ),
  active_members as (
    select pe.gender, pe.age_band, pe.prefecture, count(*)::integer as members
    from people pe
    where pe.member
    group by pe.gender, pe.age_band, pe.prefecture
  ),
  received as (
    select pe.gender, pe.age_band, pe.prefecture, count(*)::integer as proposals
    from public.proposals pr
    join people pe on pe.user_id = pr.user_id
    cross join params pa
    where pr.created_at >= pa.since and pr.created_at < p_now
      and pr.counterpart_id not in (select r.user_id from public.review_accounts r)
    group by pe.gender, pe.age_band, pe.prefecture
  )
  select gender, age_band, prefecture,
         coalesce(judged, 0), coalesce(judged_ok, 0), coalesce(score_sum, 0),
         coalesce(members, 0), coalesce(proposals, 0)
  from judged
  full join active_members using (gender, age_band, prefecture)
  full join received using (gender, age_band, prefecture)
  order by gender, age_band, prefecture;
$$;
comment on function public.admin_judgment_bias(integer, timestamptz) is
  '性別・年代・都道府県の組ごとの、判定された数・OK の数・点数の合計、利用中の人と届いた紹介の数（運営の画面。設計判断 95）';

revoke all on function public.admin_judgment_bias(integer, timestamptz) from public, anon, authenticated;
grant execute on function public.admin_judgment_bias(integer, timestamptz) to service_role;
