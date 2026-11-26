-- =============================================================================
-- 毎晩のAIの会話の上限（オーナーの判断 2026-11-26。設計判断 124）
--
-- * 返事待ちの上限：返事をしていないAIマッチング（期限内の pending の提案）が
--   plan_limits.max_pending_proposals（5人）に達した人には、返事をするか期限が切れるまで、毎晩の会話を作らない。
--   日次バッチが list_matching_candidates の pending_proposals で数える（さがすで選ばれた人にも当てる。
--   選んだ本人は、自分で選んだので使える）
-- * しばらく開いていない人：最後に Web かアプリを開いてから service_settings の matching_inactive_days（7日）
--   たった人は、毎晩の会話を作らず、さがすの一覧にも出さない。開けば、翌晩からまた会話する
-- * 最後に開いた日時（profiles.last_active_at）は、本人が開いたときに touch_activity が記録する（1時間に1回まで）
-- * 1晩に話す人数（plan_limits.daily_sessions。3人）と、会話1回の長さ（max_turns。12発言＝6往復）は変えない
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 最後に開いた日時（いまいる人は、このマイグレーションを当てた時を最後に開いた日時にする）
-- -----------------------------------------------------------------------------
alter table public.profiles
  add column last_active_at timestamptz not null default now();
comment on column public.profiles.last_active_at is
  '最後に Web かアプリを開いた日時（touch_activity が1時間に1回まで記録する。設計判断 124）。'
  'しばらく開いていない人には、毎晩のAIの会話を作らない';

-- -----------------------------------------------------------------------------
-- 返事待ちの上限と、しばらく開いていないとみなす日数
-- -----------------------------------------------------------------------------
alter table public.plan_limits
  add column max_pending_proposals integer not null default 5 check (max_pending_proposals >= 0);
comment on column public.plan_limits.max_pending_proposals is
  '返事をしていないAIマッチングがこの数に達したら、毎晩のAIの会話を作らない（設計判断 124）';

insert into public.service_settings (key, value, description)
values ('matching_inactive_days', '7',
        'この日数のあいだ Web もアプリも開いていない人には、毎晩のAIの会話を作らず、さがすの一覧にも出さない（設計判断 124）')
on conflict (key) do nothing;

-- -----------------------------------------------------------------------------
-- 最近開いているか（matching_inactive_days 日より前に最後に開いた人は false）
-- -----------------------------------------------------------------------------
create function public.recently_active(p_last_active_at timestamptz)
returns boolean
language sql
stable
set search_path = ''
as $$
  select p_last_active_at > now() - make_interval(days => coalesce(
    (select (s.value #>> '{}')::int from public.service_settings s
     where s.key = 'matching_inactive_days'), 7));
$$;
revoke all on function public.recently_active(timestamptz) from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 開いたことを記録する（Web はページを開いたとき、アプリは起動したときと前面に戻ったときに呼ぶ）。
-- 書き込みを減らすため、前の記録から1時間たっていなければ何もしない
-- -----------------------------------------------------------------------------
create function public.touch_activity()
returns void
language sql
security definer
set search_path = ''
as $$
  update public.profiles
  set last_active_at = now()
  where user_id = (select auth.uid())
    and last_active_at < now() - interval '1 hour';
$$;
revoke all on function public.touch_activity() from public, anon;
grant execute on function public.touch_activity() to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 日次バッチの対象者（前の版は 20261126100000_location.sql）：しばらく開いていない人を外し、
-- 返事をしていないAIマッチングの数（pending_proposals）を足す
-- -----------------------------------------------------------------------------
drop function public.list_matching_candidates();
create function public.list_matching_candidates()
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
  style jsonb,
  cell_lat integer,
  cell_lng integer,
  max_distance_km smallint,
  pending_proposals integer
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
  ),
  awaiting as (
    select pr.user_id, count(*)::int as n
    from public.proposals pr
    where pr.status = 'pending' and pr.expires_at > now()
    group by pr.user_id
  )
  select p.user_id, p.display_name, p.gender, p.seeking_gender, p.birth_date, p.prefecture, p.plan,
         ap.id, ap.persona_text, ap.hard_constraints, ap.style,
         l.cell_lat, l.cell_lng, l.max_distance_km,
         coalesce(aw.n, 0)
  from public.profiles p
  join public.agent_personas ap on ap.user_id = p.user_id and ap.is_active
  left join reported r on r.reported_id = p.user_id
  left join awaiting aw on aw.user_id = p.user_id
  left join public.user_locations l
    on l.user_id = p.user_id and l.updated_at > now() - interval '90 days'
  where p.status = 'active'
    and p.age_verified_at is not null
    and p.reverification_requested_at is null
    and p.prefecture in (select code from areas)
    and p.gender is not null
    and p.seeking_gender is not null
    and p.birth_date is not null
    and coalesce(r.open_reports, 0) < (select n from threshold)
    and coalesce(r.open_minor_reports, 0) = 0
    and not exists (select 1 from public.review_accounts ra where ra.user_id = p.user_id)
    and public.recently_active(p.last_active_at);
$$;
revoke all on function public.list_matching_candidates() from public, anon, authenticated;
grant execute on function public.list_matching_candidates() to service_role;

-- -----------------------------------------------------------------------------
-- さがすの一覧に今出せる人（前の版は 20261126110000_discover.sql）：しばらく開いていない人を出さない
-- （見る本人は、開いているので関係ない。さがすに加われるか（discover_member）は変えない）
-- -----------------------------------------------------------------------------
create or replace function public.discover_visible(p_viewer uuid)
returns table (user_id uuid, list_position bigint)
language sql
stable
set search_path = ''
as $$
  select c.candidate_id, c.list_position
  from public.discover_lists dl
  join public.profiles me on me.user_id = dl.user_id
  cross join lateral unnest(dl.candidate_ids) with ordinality as c (candidate_id, list_position)
  join public.profiles p on p.user_id = c.candidate_id
  where dl.user_id = p_viewer
    and p.user_id <> p_viewer
    and p.discoverable
    and p.gender = me.seeking_gender
    and p.seeking_gender = me.gender
    and public.discover_member(p.user_id)
    and public.recently_active(p.last_active_at)
    and not exists (
      select 1 from public.blocks b
      where (b.blocker_id = p_viewer and b.blocked_id = p.user_id)
         or (b.blocker_id = p.user_id and b.blocked_id = p_viewer)
    )
    and not exists (
      select 1 from public.agent_sessions s
      where least(s.user_a, s.user_b) = least(p_viewer, p.user_id)
        and greatest(s.user_a, s.user_b) = greatest(p_viewer, p.user_id)
    );
$$;
revoke all on function public.discover_visible(uuid) from public, anon, authenticated;
