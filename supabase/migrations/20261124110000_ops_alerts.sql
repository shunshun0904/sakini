-- =============================================================================
-- 運営への通知（通報の急増・審査の滞留）と、公開後に追う指標（設計判断 66）
-- 設計書「非機能要件」：通報の急増、審査待ちの滞留を運営に通知する
-- 設計書「公開後に追う指標」：年齢確認完了率・1人あたり提案数・本人承認率・マッチ数・往復率・1人あたりLLM費用
-- 通知を送るのはワーカーの定期のジョブ（sakini_worker.ops_alerts。EventBridge Scheduler が1時間ごとに起動）
-- =============================================================================

-- 基準（オーナーの判断：通報は24時間で5件以上、審査は24時間以上の待ち。同じ通知は1日1回まで）
insert into public.service_settings (key, value, description) values
  ('report_spike_threshold', '5',
   '直近 report_spike_window_hours 時間の通報がこの件数以上になったら、運営に通知する'),
  ('report_spike_window_hours', '24',
   '通報の急増を数える時間（時間）'),
  ('review_backlog_hours', '24',
   '年齢確認か写真の審査が、この時間以上待っていたら運営に通知する'),
  ('ops_alert_cooldown_hours', '24',
   '同じ種類の運営への通知を、この時間は送り直さない')
on conflict (key) do nothing;

-- -----------------------------------------------------------------------------
-- ops_alerts：運営への通知を最後に送った時刻（同じ通知を送りすぎないため）
-- -----------------------------------------------------------------------------
create table public.ops_alerts (
  kind text primary key check (kind in ('report_spike', 'review_backlog')),
  last_sent_at timestamptz not null
);
comment on table public.ops_alerts is '運営への通知（通報の急増・審査の滞留）を最後に送った時刻。ワーカーだけが使う';

alter table public.ops_alerts enable row level security;
revoke all on public.ops_alerts from anon, authenticated;
grant all on public.ops_alerts to service_role;

-- -----------------------------------------------------------------------------
-- 送るべき運営への通知を取り出し、送った時刻を記録する（同時に2つ動いても、二重に送らない）
--   report_spike：直近の通報が基準の件数以上
--   review_backlog：基準の時間以上待っている年齢確認・写真の審査がある
-- 前回送ってから ops_alert_cooldown_hours たっていないものは返さない
-- -----------------------------------------------------------------------------
create or replace function public.claim_ops_alerts(p_now timestamptz default now())
returns table (
  kind text,
  item_count integer,
  age_count integer,
  photo_count integer,
  oldest_at timestamptz,
  threshold integer,
  window_hours integer,
  notified_at timestamptz
)
language sql
security definer
set search_path = ''
as $$
  with settings as (
    select
      coalesce((select (value #>> '{}')::int from public.service_settings
                where key = 'report_spike_threshold'), 5) as spike_threshold,
      coalesce((select (value #>> '{}')::int from public.service_settings
                where key = 'report_spike_window_hours'), 24) as spike_window,
      coalesce((select (value #>> '{}')::int from public.service_settings
                where key = 'review_backlog_hours'), 24) as backlog_hours,
      coalesce((select (value #>> '{}')::int from public.service_settings
                where key = 'ops_alert_cooldown_hours'), 24) as cooldown_hours
  ),
  spike as (
    select 'report_spike'::text as kind,
           count(r.id)::integer as item_count,
           0 as age_count,
           0 as photo_count,
           min(r.created_at) as oldest_at,
           s.spike_threshold as threshold,
           s.spike_window as window_hours
    from settings s
    left join public.reports r
      on r.created_at > p_now - make_interval(hours => s.spike_window)
    group by s.spike_threshold, s.spike_window
  ),
  backlog as (
    select 'review_backlog'::text as kind,
           (b.age_count + b.photo_count)::integer as item_count,
           b.age_count,
           b.photo_count,
           least(b.oldest_age, b.oldest_photo) as oldest_at,
           s.backlog_hours as threshold,
           s.backlog_hours as window_hours
    from settings s
    cross join lateral (
      select
        (select count(*)::integer from public.age_verifications a
         where a.status = 'pending'
           and a.created_at <= p_now - make_interval(hours => s.backlog_hours)) as age_count,
        (select count(*)::integer from public.photos ph
         where ph.review_status = 'pending'
           and ph.created_at <= p_now - make_interval(hours => s.backlog_hours)) as photo_count,
        (select min(a.created_at) from public.age_verifications a
         where a.status = 'pending'
           and a.created_at <= p_now - make_interval(hours => s.backlog_hours)) as oldest_age,
        (select min(ph.created_at) from public.photos ph
         where ph.review_status = 'pending'
           and ph.created_at <= p_now - make_interval(hours => s.backlog_hours)) as oldest_photo
    ) b
  ),
  due as (
    select * from spike where item_count >= threshold
    union all
    select * from backlog where item_count > 0
  ),
  claimed as (
    insert into public.ops_alerts as o (kind, last_sent_at)
    select d.kind, p_now from due d
    on conflict (kind) do update
      set last_sent_at = excluded.last_sent_at
      where o.last_sent_at <= p_now - make_interval(hours => (select cooldown_hours from settings))
    returning o.kind, o.last_sent_at
  )
  select d.kind, d.item_count, d.age_count, d.photo_count, d.oldest_at, d.threshold, d.window_hours,
         c.last_sent_at
  from due d
  join claimed c on c.kind = d.kind
  order by d.kind;
$$;

comment on function public.claim_ops_alerts(timestamptz) is
  '運営への通知（通報の急増・審査の滞留）のうち、送るべきものを取り出して記録する（ワーカーだけが使う）';

-- 送れなかったときに記録を戻す（次の回にもう一度送る）
create or replace function public.release_ops_alert(p_kind text, p_notified_at timestamptz)
returns void
language sql
security definer
set search_path = ''
as $$
  delete from public.ops_alerts where kind = p_kind and last_sent_at = p_notified_at;
$$;

comment on function public.release_ops_alert(text, timestamptz) is
  '運営への通知を送れなかったとき、送った記録を戻す（ワーカーだけが使う）';

-- -----------------------------------------------------------------------------
-- 公開後に追う指標（設計書）。運営の画面の「概要」で使う
--   年齢確認完了率：提供エリア内の登録者（退会・利用停止を除く）のうち、年齢確認が承認された割合
--   1人あたり提案数：直近7日に届いた提案 ÷ 利用中で年齢確認済みの人
--   本人承認率：直近7日の提案のうち「いいね」した割合（回答待ちは除き、期限切れは含める）
--   マッチ数：直近7日に成立した本マッチング
--   往復率：直近7日に成立した本マッチングのうち、2人とも3通以上送った割合
--   1人あたりLLM費用：直近30日の会話のトークン数（費用は画面で計算する）÷ 利用中で年齢確認済みの人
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
  registrants as (
    select p.user_id, p.age_verified_at
    from public.profiles p
    where p.prefecture in (select prefecture from area)
      and p.status not in ('deleted', 'banned')
  ),
  week_proposals as (
    select status from public.proposals where created_at > p_now - interval '7 days'
  ),
  week_matches as (
    select m.id, m.user_a, m.user_b from public.matches m
    where m.created_at > p_now - interval '7 days'
  ),
  month_sessions as (
    select token_usage from public.agent_sessions
    where created_at > p_now - interval '30 days'
  )
  select
    (select count(*)::integer from registrants),
    (select count(*)::integer from registrants where age_verified_at is not null),
    (select count(*)::integer from public.profiles
     where status = 'active' and age_verified_at is not null),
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

comment on function public.admin_metrics(timestamptz) is
  '設計書の「公開後に追う指標」を数える（運営の画面だけが使う）';

revoke all on function public.claim_ops_alerts(timestamptz) from public, anon, authenticated;
revoke all on function public.release_ops_alert(text, timestamptz) from public, anon, authenticated;
revoke all on function public.admin_metrics(timestamptz) from public, anon, authenticated;
grant execute on function public.claim_ops_alerts(timestamptz) to service_role;
grant execute on function public.release_ops_alert(text, timestamptz) to service_role;
grant execute on function public.admin_metrics(timestamptz) to service_role;
