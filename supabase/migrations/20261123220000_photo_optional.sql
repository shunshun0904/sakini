-- =============================================================================
-- 女性のプロフィールの顔写真を必須にしない（オーナーの判断）
--   * 日次バッチの対象者に、承認済みの写真の条件を付けない（男女とも写真は任意）
--   * 友だち紹介は、年齢確認が済んだときに成立する（女性も写真の承認を待たない）
--   なりすましは、登録時の顔認証（20261123210000_face_check.sql）で防ぐ。
--   写真とプロフィールの充実は、画面の「プロフィールの充実度」で勧める（会話相手の選び方は変えない）
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 日次バッチの対象者（20261123170000_billing.sql から、女性の写真の条件を外す）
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
    select reported_id, count(*) as open_reports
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
    and coalesce(r.open_reports, 0) < (select n from threshold);
$$;

-- -----------------------------------------------------------------------------
-- 友だち紹介の成立（20261123190000_referrals.sql から、女性の写真の条件を外す）
-- -----------------------------------------------------------------------------
create or replace function private.qualify_referral(p_invitee uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ref public.referrals%rowtype;
  v_invitee public.profiles%rowtype;
  v_inviter public.profiles%rowtype;
  v_month_start timestamptz;
  v_rewarded_this_month integer;
  v_inviter_ok boolean;
begin
  select * into v_ref from public.referrals
  where invitee_id = p_invitee and status = 'pending'
  for update;
  if not found then
    return;
  end if;

  select * into v_invitee from public.profiles where user_id = p_invitee;
  if v_invitee.age_verified_at is null or v_invitee.status in ('banned', 'deleted') then
    return;
  end if;

  select * into v_inviter from public.profiles where user_id = v_ref.inviter_id;
  v_month_start := date_trunc('month', now() at time zone 'Asia/Tokyo') at time zone 'Asia/Tokyo';
  select count(*) into v_rewarded_this_month
  from public.referral_rewards
  where user_id = v_ref.inviter_id and role = 'inviter' and created_at >= v_month_start;
  v_inviter_ok := coalesce(v_inviter.status not in ('banned', 'deleted'), false)
    and v_rewarded_this_month < 5;

  update public.referrals
  set status = 'qualified', qualified_at = now(), inviter_rewarded = v_inviter_ok
  where invitee_id = p_invitee;

  perform private.grant_referral_reward(p_invitee, p_invitee, 'invitee', v_invitee.gender);
  if v_inviter_ok then
    perform private.grant_referral_reward(p_invitee, v_ref.inviter_id, 'inviter', v_inviter.gender);
  end if;
end;
$$;
revoke all on function private.qualify_referral(uuid) from public;

-- 写真の承認では、紹介は成立しなくなった
drop trigger photos_qualify_referral on public.photos;
