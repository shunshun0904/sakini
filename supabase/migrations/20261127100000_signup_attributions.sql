-- =============================================================================
-- 広告の効果測定（Notion #12。設計判断 129）
--
-- 広告などのリンク（utm 付き）から来て登録した人を、来た元・媒体・キャンペーンごとに数える。
--   * 登録＝初めて規約に同意したとき（同意のし直しでは数えない）。1人1行
--   * Web はサーバーが Cookie（30日、最後に来た広告で上書き）から、アプリは Google Play の参照元から読む
--   * 登録のあと、利用開始（手続きを終えて年齢確認が済んだ）と有料会員（有料会員の状態が一度でも active）に
--     なった時刻を、この表に書き足す。退会して結び付きを外しても、数が変わらないように
--   * 利用者は読めず書けない（service role と、決まった関数だけ）。退会したら user_id を外す（数は残す）
-- =============================================================================

create table public.signup_attributions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid unique references public.profiles (user_id) on delete set null,
  platform text not null check (platform in ('web', 'app')),
  source text not null check (source ~ '^[A-Za-z0-9._-]{1,64}$'),
  medium text check (medium ~ '^[A-Za-z0-9._-]{1,64}$'),
  campaign text check (campaign ~ '^[A-Za-z0-9._-]{1,64}$'),
  landed_at timestamptz,
  registered_at timestamptz not null default now(),
  activated_at timestamptz,
  paid_at timestamptz
);
comment on table public.signup_attributions is
  '広告などのリンクから来て登録した人の、来た元・媒体・キャンペーン（設計判断 129）。退会したら user_id を外す';
comment on column public.signup_attributions.platform is '登録した場所（web＝Web、app＝アプリ）';
comment on column public.signup_attributions.source is '来た元（utm_source）';
comment on column public.signup_attributions.medium is '媒体（utm_medium）';
comment on column public.signup_attributions.campaign is 'キャンペーン（utm_campaign）';
comment on column public.signup_attributions.landed_at is
  '広告などのリンクから来た時刻（アプリは、アプリを入れた時刻）';
comment on column public.signup_attributions.registered_at is '登録した時刻（初めて規約に同意した時刻）';
comment on column public.signup_attributions.activated_at is '利用を始めた時刻（手続きを終え、年齢確認が済んだ）';
comment on column public.signup_attributions.paid_at is '初めて有料会員になった時刻（無料期間は含めない）';

create index signup_attributions_registered_at_idx on public.signup_attributions (registered_at);

alter table public.signup_attributions enable row level security;
revoke all on public.signup_attributions from anon, authenticated;
grant select on public.signup_attributions to service_role;

-- -----------------------------------------------------------------------------
-- 登録したときに記録する（登録の同意の API が呼ぶ。service role だけ）。記録したら true
-- -----------------------------------------------------------------------------
create function public.record_signup_attribution(
  p_user_id uuid,
  p_platform text,
  p_source text,
  p_medium text default null,
  p_campaign text default null,
  p_landed_at timestamptz default null
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  -- 先の時刻は、いまに丸める（端末の時計のずれ）
  v_landed_at timestamptz := case when p_landed_at is null then null else least(p_landed_at, now()) end;
  v_count integer;
begin
  -- 初めて規約に同意するとき（登録）だけ数える。規約の版が上がったときの同意のし直しでは数えない
  if not exists (
    select 1 from public.profiles p
    where p.user_id = p_user_id and p.consented_at is null and p.status not in ('banned', 'deleted')
  ) then
    return false;
  end if;
  -- 審査用アカウントは数えない（ほかの指標と同じ）
  if exists (select 1 from public.review_accounts ra where ra.user_id = p_user_id) then
    return false;
  end if;
  -- 来てから30日を過ぎていれば数えない（オーナーの判断。Web は Cookie の期限で、アプリはアプリを入れた時刻で）
  if v_landed_at is not null and v_landed_at < now() - interval '30 days' then
    return false;
  end if;

  insert into public.signup_attributions
    (user_id, platform, source, medium, campaign, landed_at, activated_at, paid_at)
  select p_user_id, p_platform, p_source, p_medium, p_campaign, v_landed_at,
         case when p.status = 'active' and p.age_verified_at is not null then now() end,
         case when exists (
           select 1 from public.subscriptions s where s.user_id = p_user_id and s.status = 'active'
         ) then now() end
  from public.profiles p
  where p.user_id = p_user_id
  on conflict (user_id) do nothing;
  get diagnostics v_count = row_count;
  return v_count > 0;
end;
$$;
comment on function public.record_signup_attribution(uuid, text, text, text, text, timestamptz) is
  '登録したとき（初めて規約に同意したとき）に、広告などの来た元を記録する（設計判断 129）';
revoke all on function public.record_signup_attribution(uuid, text, text, text, text, timestamptz)
  from public, anon, authenticated;
grant execute on function public.record_signup_attribution(uuid, text, text, text, text, timestamptz)
  to service_role;

-- -----------------------------------------------------------------------------
-- 利用開始と有料会員になった時刻を書き足す（最初の1回だけ）
-- -----------------------------------------------------------------------------
create function public.stamp_signup_attribution_activated()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.signup_attributions
  set activated_at = now()
  where user_id = new.user_id and activated_at is null;
  return null;
end;
$$;
revoke all on function public.stamp_signup_attribution_activated() from public, anon, authenticated;

create trigger profiles_stamp_signup_attribution
  after update of status, age_verified_at on public.profiles
  for each row
  when (new.status = 'active' and new.age_verified_at is not null)
  execute function public.stamp_signup_attribution_activated();

create function public.stamp_signup_attribution_paid()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.signup_attributions
  set paid_at = now()
  where user_id = new.user_id and paid_at is null;
  return null;
end;
$$;
revoke all on function public.stamp_signup_attribution_paid() from public, anon, authenticated;

-- 無料期間（trialing。友だち紹介の1か月無料など）は数えず、支払いが始まった（active）ときに数える
create trigger subscriptions_stamp_signup_attribution
  after insert or update of status on public.subscriptions
  for each row
  when (new.status = 'active')
  execute function public.stamp_signup_attribution_paid();

-- -----------------------------------------------------------------------------
-- 運営の画面「広告・キャンペーン」（service role だけ）。p_since より後に登録した人（null なら全部）
-- -----------------------------------------------------------------------------
create function public.admin_signup_attributions(p_since timestamptz default null)
returns table (
  platform text,
  source text,
  medium text,
  campaign text,
  registered integer,
  activated integer,
  paid integer
)
language sql
stable
security definer
set search_path = ''
as $$
  select a.platform, a.source, a.medium, a.campaign,
         count(*)::int, count(a.activated_at)::int, count(a.paid_at)::int
  from public.signup_attributions a
  where (p_since is null or a.registered_at >= p_since)
    and not exists (select 1 from public.review_accounts ra where ra.user_id = a.user_id)
  group by a.platform, a.source, a.medium, a.campaign
  order by count(*) desc, a.source, a.medium nulls first, a.campaign nulls first, a.platform;
$$;
revoke all on function public.admin_signup_attributions(timestamptz) from public, anon, authenticated;
grant execute on function public.admin_signup_attributions(timestamptz) to service_role;

-- 期間の登録の合計（規約に同意した人。退会した人も含む）と、そのうち広告などから来た人
create function public.admin_signup_totals(p_since timestamptz default null)
returns table (registered integer, attributed integer)
language sql
stable
security definer
set search_path = ''
as $$
  select
    (select count(*)::int
     from public.profiles p
     where p.consented_at is not null
       and (p_since is null or p.created_at >= p_since)
       and not exists (select 1 from public.review_accounts ra where ra.user_id = p.user_id)),
    (select count(*)::int
     from public.signup_attributions a
     where (p_since is null or a.registered_at >= p_since)
       and not exists (select 1 from public.review_accounts ra where ra.user_id = a.user_id));
$$;
revoke all on function public.admin_signup_totals(timestamptz) from public, anon, authenticated;
grant execute on function public.admin_signup_totals(timestamptz) to service_role;

-- -----------------------------------------------------------------------------
-- 退会（20261126120000_discover_bonus.sql の purge_user_data に、結び付きを外すのを足す）。
-- 退会は profiles を消さない（匿名にして残す）ので、外部キーの on delete set null では外れない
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

  -- さがす（設計判断 122・123）：選んだ・選ばれた記録と、一覧の候補、ログインボーナスの残り
  -- （同じく on delete cascade では消えない）
  delete from public.picks where picker_id = p_user_id or target_id = p_user_id;
  delete from public.discover_lists where user_id = p_user_id;
  delete from public.discover_bonuses where user_id = p_user_id;

  -- 広告の効果測定（設計判断 129）：数は残し、利用者との結び付きだけを外す
  update public.signup_attributions set user_id = null where user_id = p_user_id;
end;
$$;

revoke all on function public.purge_user_data(uuid) from public, anon, authenticated;
grant execute on function public.purge_user_data(uuid) to service_role;
