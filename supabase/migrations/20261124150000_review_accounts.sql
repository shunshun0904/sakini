-- =============================================================================
-- 審査用アカウント（設計判断 76）
-- Google Play の審査では、ワンタイムコードを通らずに何度でも使えるログイン情報が要る。
-- 審査用アカウント（reviewer）はパスワードでログインし、運営が作る架空のお相手（counterpart）とだけ組む。
-- どちらも実在の利用者とは組まない（日次バッチの対象から外す）。公開後に追う指標にも数えない。
-- 作成と作り直しは apps/web/scripts/review-account.mjs（service role）で行う
-- =============================================================================

create table public.review_accounts (
  user_id uuid primary key references public.profiles (user_id) on delete cascade,
  role text not null check (role in ('reviewer', 'counterpart')),
  created_at timestamptz not null default now()
);
comment on table public.review_accounts is
  '審査用アカウント（reviewer）と、運営が作る架空のお相手（counterpart）。日次バッチと指標から外す。service role だけが扱う';

alter table public.review_accounts enable row level security;
revoke all on public.review_accounts from anon, authenticated;
grant all on public.review_accounts to service_role;

-- -----------------------------------------------------------------------------
-- 日次バッチの対象者（20261124140000_report_categories.sql から、審査用アカウントを外す）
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
    select reported_id,
           count(*) as open_reports,
           count(*) filter (where category = 'minor') as open_minor_reports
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
    and coalesce(r.open_reports, 0) < (select n from threshold)
    and coalesce(r.open_minor_reports, 0) = 0
    and not exists (select 1 from public.review_accounts ra where ra.user_id = p.user_id);
$$;

-- -----------------------------------------------------------------------------
-- 公開後に追う指標（20261124110000_ops_alerts.sql から、審査用アカウントの分を外す）
-- -----------------------------------------------------------------------------
create or replace function public.admin_metrics(p_now timestamptz default now())
returns table (
  area_registered integer,
  area_verified integer,
  verified_users integer,
  proposals_week integer,
  proposals_decided integer,
  proposals_accepted integer,
  matches_week integer,
  matches_round_trip integer,
  input_tokens_month bigint,
  output_tokens_month bigint,
  cache_write_tokens_month bigint,
  cache_read_tokens_month bigint
)
language sql
stable
security definer
set search_path = ''
as $$
  with area as (
    select jsonb_array_elements_text(value) as prefecture
    from public.service_settings
    where key = 'service_area_prefectures' and jsonb_typeof(value) = 'array'
  ),
  review as (
    select user_id from public.review_accounts
  ),
  registrants as (
    select p.user_id, p.age_verified_at
    from public.profiles p
    where p.prefecture in (select prefecture from area)
      and p.status not in ('deleted', 'banned')
      and p.user_id not in (select user_id from review)
  ),
  week_proposals as (
    select status from public.proposals
    where created_at > p_now - interval '7 days'
      and user_id not in (select user_id from review)
  ),
  week_matches as (
    select m.id, m.user_a, m.user_b from public.matches m
    where m.created_at > p_now - interval '7 days'
      and m.user_a not in (select user_id from review)
      and m.user_b not in (select user_id from review)
  ),
  month_sessions as (
    select token_usage from public.agent_sessions
    where created_at > p_now - interval '30 days'
  )
  select
    (select count(*)::integer from registrants),
    (select count(*)::integer from registrants where age_verified_at is not null),
    (select count(*)::integer from public.profiles
     where status = 'active' and age_verified_at is not null
       and user_id not in (select user_id from review)),
    (select count(*)::integer from week_proposals),
    (select count(*)::integer from week_proposals where status <> 'pending'),
    (select count(*)::integer from week_proposals where status = 'accepted'),
    (select count(*)::integer from week_matches),
    (select count(*)::integer from week_matches wm
     where (select count(*) from public.messages x
            where x.match_id = wm.id and x.sender_id = wm.user_a) >= 3
       and (select count(*) from public.messages x
            where x.match_id = wm.id and x.sender_id = wm.user_b) >= 3),
    (select coalesce(sum((token_usage->>'input_tokens')::numeric), 0)::bigint from month_sessions),
    (select coalesce(sum((token_usage->>'output_tokens')::numeric), 0)::bigint from month_sessions),
    (select coalesce(sum((token_usage->>'cache_creation_input_tokens')::numeric), 0)::bigint
     from month_sessions),
    (select coalesce(sum((token_usage->>'cache_read_input_tokens')::numeric), 0)::bigint
     from month_sessions);
$$;
