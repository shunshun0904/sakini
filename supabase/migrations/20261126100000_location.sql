-- =============================================================================
-- 位置情報（おおよその場所）と、お相手との距離の目安（設計判断 118。docs/location.md）
--
-- * 同意した人だけ。端末の位置を、端末の中で約2km四方のマス（緯度 0.02 度 × 経度 0.025 度）に丸め、
--   マスの番号だけを受け取る。正確な座標は受け取らず、持たない。最新の1か所だけで、履歴は持たない
-- * 書き込みは利用者向けの API（/api/location。service role）だけ。利用者は自分の設定（距離の条件・
--   同意した日時・最後に更新した日時）だけを読める。マスは本人にも返さない
-- * 距離の目安（5段階）は、提案を作るときに一度だけ計算して提案に残す。いつでも距離を問い合わせられる
--   関数は作らない（場所を少しずつ変えて問い合わせ、相手の位置を割り出す手口を防ぐ）
-- * 最後に更新してから90日たった場所は、使わずに消す（packages/shared の LOCATION_RETENTION_DAYS と同じ）
-- =============================================================================

create type public.distance_band as enum (
  'within_5km', 'within_10km', 'within_30km', 'within_50km', 'over_50km'
);
comment on type public.distance_band is
  'お相手との距離の目安（5段階）。packages/shared の DISTANCE_BANDS と同じ';

create table public.user_locations (
  user_id uuid primary key references public.profiles (user_id) on delete cascade,
  -- マスの番号（緯度 ÷ 0.02、経度 ÷ 0.025 を切り捨てた整数）。範囲は日本をおおまかに囲む四角
  cell_lat integer not null check (cell_lat between 1000 and 2299),
  cell_lng integer not null check (cell_lng between 4880 and 6159),
  -- お相手の条件「○km以内」（null はこだわらない）
  max_distance_km smallint check (max_distance_km in (10, 30, 50, 100)),
  -- はじめて使うときに、説明を読んで同意した日時（やめると行ごと消える）
  consented_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table public.user_locations is
  '位置情報を使うと決めた人の、おおよその場所（約2km四方のマスの番号）と距離の条件。最新の1か所だけ';

alter table public.user_locations enable row level security;
-- Supabase は新しいテーブルを anon・authenticated に開けるので、閉じてから必要な列だけ開ける
revoke all on public.user_locations from anon, authenticated;
grant select (user_id, max_distance_km, consented_at, updated_at) on public.user_locations
  to authenticated;

create policy user_locations_select_own on public.user_locations
  for select to authenticated
  using (user_id = (select auth.uid()));
comment on policy user_locations_select_own on public.user_locations is
  '自分の設定（距離の条件・同意した日時・最後に更新した日時）だけを読める。マスの列は読めない（列の権限）。書き込みは API だけ';

-- 提案に残す距離の目安（提案を作るときに一度だけ計算する。どちらかが位置情報を使っていなければ null）
alter table public.proposals add column distance_band public.distance_band;
comment on column public.proposals.distance_band is
  'お相手との距離の目安（提案を作った時点。2人とも位置情報を使っているときだけ）。設計判断 118';

-- -----------------------------------------------------------------------------
-- 距離の計算（マスの中心どうしの大圏距離。packages/shared の distanceKmBetweenCells、
-- ワーカーの location.py と同じ式）
-- -----------------------------------------------------------------------------
create function public.location_distance_km(
  a_lat integer, a_lng integer, b_lat integer, b_lng integer
)
returns double precision
language sql
immutable
parallel safe
set search_path = ''
as $$
  select 2 * 6371 * asin(least(1, sqrt(
    power(sin(radians(((b_lat + 0.5)::double precision * 0.02::double precision)
                      - ((a_lat + 0.5)::double precision * 0.02::double precision)) / 2), 2)
    + cos(radians((a_lat + 0.5)::double precision * 0.02::double precision))
      * cos(radians((b_lat + 0.5)::double precision * 0.02::double precision))
      * power(sin(radians(((b_lng + 0.5)::double precision * 0.025::double precision)
                          - ((a_lng + 0.5)::double precision * 0.025::double precision)) / 2), 2)
  )));
$$;
comment on function public.location_distance_km(integer, integer, integer, integer) is
  '2つのマスの中心どうしの距離（km）';

create function public.distance_band_of(p_km double precision)
returns public.distance_band
language sql
immutable
parallel safe
set search_path = ''
as $$
  select case
    when p_km is null then null
    when p_km <= 5 then 'within_5km'::public.distance_band
    when p_km <= 10 then 'within_10km'::public.distance_band
    when p_km <= 30 then 'within_30km'::public.distance_band
    when p_km <= 50 then 'within_50km'::public.distance_band
    else 'over_50km'::public.distance_band
  end;
$$;
comment on function public.distance_band_of(double precision) is
  '距離（km）を5段階の目安に丸める（境目ちょうどは近い方）';

-- 2人の今の場所から目安を出す（どちらかがない・古いときは null）。提案を作る関数の中だけで使う
create function public.distance_band_between(p_a uuid, p_b uuid)
returns public.distance_band
language sql
stable
set search_path = ''
as $$
  select public.distance_band_of(
    public.location_distance_km(la.cell_lat, la.cell_lng, lb.cell_lat, lb.cell_lng))
  from public.user_locations la
  join public.user_locations lb on lb.user_id = p_b
  where la.user_id = p_a
    and la.updated_at > now() - interval '90 days'
    and lb.updated_at > now() - interval '90 days';
$$;
comment on function public.distance_band_between(uuid, uuid) is
  '2人の距離の目安。提案を作るときだけ使う（利用者は呼べない）';

-- 最後に更新してから90日たった場所を消す（日次バッチが毎晩呼ぶ）。消した件数を返す
create function public.purge_stale_locations()
returns integer
language sql
set search_path = ''
as $$
  with gone as (
    delete from public.user_locations
    where updated_at <= now() - interval '90 days'
    returning 1
  )
  select count(*)::int from gone;
$$;
comment on function public.purge_stale_locations() is
  '最後に更新してから90日たった位置情報を消す（日次バッチ）';

-- 位置情報を使うのをやめる（API の DELETE が呼ぶ）：場所と条件を消し、過去の提案に出していた距離の目安も消す
-- （目安は本人の場所から出した値なので、やめたあとは残さない。1つの関数にして、まとめて消す）
create function public.stop_location_sharing(p_user_id uuid)
returns void
language sql
set search_path = ''
as $$
  delete from public.user_locations where user_id = p_user_id;
  update public.proposals set distance_band = null
  where (user_id = p_user_id or counterpart_id = p_user_id) and distance_band is not null;
$$;
comment on function public.stop_location_sharing(uuid) is
  '位置情報をやめる：場所と条件を消し、過去の提案の距離の目安も消す（API だけが呼ぶ）';

revoke all on function public.location_distance_km(integer, integer, integer, integer)
  from public, anon, authenticated;
revoke all on function public.stop_location_sharing(uuid) from public, anon, authenticated;
grant execute on function public.stop_location_sharing(uuid) to service_role;

-- -----------------------------------------------------------------------------
-- 退会（前の版は 20261125200000_google_play_billing.sql）：位置情報も消す
-- -----------------------------------------------------------------------------
create or replace function public.purge_user_data(p_user_id uuid)
returns table (bucket text, path text)
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform 1 from public.profiles where user_id = p_user_id for update;
  if not found then
    raise exception 'profile not found' using errcode = 'P0002';
  end if;

  return query
    select 'photos'::text, ph.storage_path from public.photos ph where ph.user_id = p_user_id
    union all
    select 'id-documents'::text, av.storage_path
    from public.age_verifications av
    where av.user_id = p_user_id and av.storage_path is not null
    union all
    select 'id-documents'::text, av.selfie_path
    from public.age_verifications av
    where av.user_id = p_user_id and av.selfie_path is not null;

  delete from public.photos where user_id = p_user_id;
  delete from public.questionnaire_answers where user_id = p_user_id;
  delete from public.agent_personas where user_id = p_user_id;
  delete from public.selfie_challenges where user_id = p_user_id;

  -- 審査待ちは取り下げにする（審査記録は残す）
  update public.age_verifications
  set status = 'rejected', reviewed_at = now(), reject_reason = '退会により取り下げ'
  where user_id = p_user_id and status = 'pending';

  update public.age_verifications
  set storage_path = null, selfie_path = null, image_deleted_at = coalesce(image_deleted_at, now())
  where user_id = p_user_id and (storage_path is not null or selfie_path is not null);

  update public.proposals
  set status = 'expired'
  where (user_id = p_user_id or counterpart_id = p_user_id) and status = 'pending';

  update public.matches
  set status = 'closed', closed_at = now()
  where p_user_id in (user_a, user_b) and status = 'active';

  update public.profiles
  set display_name = null,
      gender = null,
      seeking_gender = null,
      birth_date = null,
      prefecture = null,
      questionnaire_completed_at = null,
      email_notifications = false,
      status = 'deleted',
      deleted_at = now()
  where user_id = p_user_id;

  -- 本人が送ったご意見と一言（本文に本人のことが書かれていることがあるため。退会の理由は、もともと結び付けない）
  delete from public.feedback where user_id = p_user_id;

  -- 端末と通信元の記録（設計判断 100）
  delete from public.account_signals where user_id = p_user_id;

  -- アプリのプッシュ通知の宛先（設計判断 102）
  delete from public.push_tokens where user_id = p_user_id;

  -- Google Play の購入の記録と、Google Play に渡した ID（設計判断 106）
  delete from public.google_play_purchases where user_id = p_user_id;
  delete from public.store_accounts where user_id = p_user_id;

  -- 位置情報（設計判断 118）：場所と条件を消し、過去の提案に出していた距離の目安も消す。
  -- 退会は profiles を消さない（匿名にして残す）ので、外部キーの on delete cascade では消えない
  perform public.stop_location_sharing(p_user_id);
end;
$$;

revoke all on function public.purge_user_data(uuid) from public, anon, authenticated;
grant execute on function public.purge_user_data(uuid) to service_role;
revoke all on function public.distance_band_of(double precision) from public, anon, authenticated;
revoke all on function public.distance_band_between(uuid, uuid) from public, anon, authenticated;
revoke all on function public.purge_stale_locations() from public, anon, authenticated;
grant execute on function public.location_distance_km(integer, integer, integer, integer)
  to service_role;
grant execute on function public.distance_band_of(double precision) to service_role;
grant execute on function public.distance_band_between(uuid, uuid) to service_role;
grant execute on function public.purge_stale_locations() to service_role;

-- -----------------------------------------------------------------------------
-- 日次バッチの対象者（前の版は 20261124200000_reverification.sql）：
-- 位置情報を使っている人の、マスと距離の条件を足す（90日より古い場所は使わない）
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
  max_distance_km smallint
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
         ap.id, ap.persona_text, ap.hard_constraints, ap.style,
         l.cell_lat, l.cell_lng, l.max_distance_km
  from public.profiles p
  join public.agent_personas ap on ap.user_id = p.user_id and ap.is_active
  left join reported r on r.reported_id = p.user_id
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
    and not exists (select 1 from public.review_accounts ra where ra.user_id = p.user_id);
$$;
revoke all on function public.list_matching_candidates() from public, anon, authenticated;
grant execute on function public.list_matching_candidates() to service_role;

-- -----------------------------------------------------------------------------
-- 会話の完了と提案（前の版は 20261125170000_conversation_flags.sql）：提案に距離の目安を残す
-- -----------------------------------------------------------------------------
create or replace function public.complete_agent_session(
  p_session_id uuid,
  p_messages jsonb,
  p_judgments jsonb,
  p_token_usage jsonb,
  p_create_proposals boolean,
  p_ttl_hours integer
)
returns table (proposal_id uuid, user_id uuid, counterpart_id uuid)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_session public.agent_sessions;
  v_compatibility numeric;
  v_distance_band public.distance_band;
begin
  select * into v_session from public.agent_sessions where id = p_session_id for update;
  if not found then
    raise exception 'session not found' using errcode = 'P0002';
  end if;
  if v_session.status = 'done' then
    raise exception 'session already completed' using errcode = '55000';
  end if;

  delete from public.agent_messages where session_id = p_session_id;
  insert into public.agent_messages (session_id, turn, speaker, content)
  select p_session_id, (m->>'turn')::int, (m->>'speaker')::public.session_side, m->>'content'
  from jsonb_array_elements(p_messages) as m;

  delete from public.agent_judgments where session_id = p_session_id;
  insert into public.agent_judgments (session_id, side, decision, score, reasons)
  select p_session_id, (j->>'side')::public.session_side, (j->>'decision')::public.judgment_decision,
         (j->>'score')::numeric, coalesce(j->'reasons', '[]'::jsonb)
  from jsonb_array_elements(p_judgments) as j;

  -- 判定の AI が見つけた不適切な内容（設計判断 101）。発言した側（判定した側の相手）に結び付ける
  delete from public.conversation_flags where session_id = p_session_id;
  insert into public.conversation_flags (session_id, flagged_user_id, speaker, category, excerpt)
  select p_session_id,
         case when j->>'side' = 'a' then v_session.user_b else v_session.user_a end,
         (case when j->>'side' = 'a' then 'b' else 'a' end)::public.session_side,
         (c->>'category')::public.conversation_flag_category,
         left(btrim(c->>'excerpt'), 200)
  from jsonb_array_elements(p_judgments) as j
  cross join lateral jsonb_array_elements(
    case when jsonb_typeof(j->'concerns') = 'array' then j->'concerns' else '[]'::jsonb end
  ) as c
  where j->>'side' in ('a', 'b')
    and jsonb_typeof(c) = 'object'
    and c->>'category' = any (enum_range(null::public.conversation_flag_category)::text[])
    and coalesce(btrim(c->>'excerpt'), '') <> '';

  -- 相性の目安：2人の AI の判定の点数の平均（判定がなければ null）
  select round(avg((j->>'score')::numeric), 3) into v_compatibility
  from jsonb_array_elements(p_judgments) as j;

  -- 距離の目安（設計判断 118）：2人とも位置情報を使っているときだけ。ここで一度だけ計算して残す
  v_distance_band := public.distance_band_between(v_session.user_a, v_session.user_b);

  update public.agent_sessions
  set status = 'done', token_usage = coalesce(p_token_usage, '{}'::jsonb), error = null,
      finished_at = now()
  where id = p_session_id;

  -- 会話の間にブロックされた組には提案を作らない
  if p_create_proposals and not exists (
    select 1 from public.blocks b
    where (b.blocker_id = v_session.user_a and b.blocked_id = v_session.user_b)
       or (b.blocker_id = v_session.user_b and b.blocked_id = v_session.user_a)
  ) then
    return query
      insert into public.proposals as pr
        (session_id, user_id, counterpart_id, expires_at, compatibility, distance_band)
      values
        (p_session_id, v_session.user_a, v_session.user_b, now() + make_interval(hours => p_ttl_hours),
         v_compatibility, v_distance_band),
        (p_session_id, v_session.user_b, v_session.user_a, now() + make_interval(hours => p_ttl_hours),
         v_compatibility, v_distance_band)
      on conflict (session_id, user_id) do nothing
      returning pr.id, pr.user_id, pr.counterpart_id;
  end if;
end;
$$;

revoke all on function public.complete_agent_session(uuid, jsonb, jsonb, jsonb, boolean, integer)
  from public, anon, authenticated;
grant execute on function public.complete_agent_session(uuid, jsonb, jsonb, jsonb, boolean, integer)
  to service_role;

-- -----------------------------------------------------------------------------
-- 自分宛ての提案の一覧（前の版は 20261125100000_proposal_compatibility.sql）。最後の列に距離の目安を足した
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
  counterpart_interests text[],
  compatibility numeric,
  distance_band public.distance_band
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
           p.counterpart_id),
         p.compatibility,
         p.distance_band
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
