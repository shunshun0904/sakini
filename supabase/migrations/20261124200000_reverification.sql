-- =============================================================================
-- 本人確認のやり直し（設計判断 83）
-- オーナーの判断（2026-11-25）：あとから足したプロフィールの写真が本人かは、通報されたときだけ確かめる。
-- 運営が「なりすまし」などの通報を確かめ、疑わしければ、本人に年齢確認（書類と指定のポーズの自撮り）を
-- やり直してもらう。運営は新しい自撮りとプロフィールの写真を見比べて承認する。
-- やり直しが済むまで、日次バッチの対象から外し、メッセージを送れないようにする（画面もやり直しへ移す）。
-- age_verified_at は消さない（性別の固定や友だち紹介など、承認済みを前提にした決まりをそのまま保つ）
-- =============================================================================

alter table public.profiles add column reverification_requested_at timestamptz;
comment on column public.profiles.reverification_requested_at is
  '運営が本人確認のやり直しを頼んだ時刻（設計判断 83）。やり直しが承認されると null に戻る';

-- 運営の記録の種類に「本人確認のやり直しを依頼」を足す
alter table public.moderation_actions drop constraint moderation_actions_action_check;
alter table public.moderation_actions add constraint moderation_actions_action_check
  check (action in ('hide_message', 'restore_message', 'hide_photo', 'reset_display_name',
                    'request_reverification'));

-- -----------------------------------------------------------------------------
-- 運営：本人確認のやり直しを頼む（service role だけ）。年齢確認が承認済みの人だけ。
-- 出し直しの上限（設計判断 80）は、ここから数え直す
-- -----------------------------------------------------------------------------
create or replace function public.moderation_request_reverification(
  p_user_id uuid,
  p_operator uuid,
  p_reason text,
  p_report_id uuid default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.profiles
  set reverification_requested_at = now(),
      age_retry_reset_at = now()
  where user_id = p_user_id
    and status not in ('banned', 'deleted')
    and age_verified_at is not null
    and reverification_requested_at is null;
  if not found then
    raise exception 'profile not found, not verified or already requested' using errcode = 'P0002';
  end if;

  insert into public.moderation_actions (action, target_user_id, report_id, operator_id, reason)
  values ('request_reverification', p_user_id, p_report_id, p_operator, p_reason);
end;
$$;
comment on function public.moderation_request_reverification(uuid, uuid, text, uuid) is
  '運営が本人確認（年齢確認の書類と自撮り）のやり直しを頼む（設計判断 83）';
revoke all on function public.moderation_request_reverification(uuid, uuid, text, uuid)
  from public, anon, authenticated;
grant execute on function public.moderation_request_reverification(uuid, uuid, text, uuid) to service_role;

-- -----------------------------------------------------------------------------
-- 審査（20261123132000_functions.sql から）：承認したら、やり直しの依頼も済ませる
-- -----------------------------------------------------------------------------
create or replace function public.review_age_verification(
  p_verification_id uuid,
  p_reviewer_id uuid,
  p_decision public.review_status,
  p_reject_reason text default null
)
returns table (user_id uuid, storage_path text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.age_verifications;
  v_profile public.profiles;
begin
  if p_decision not in ('approved', 'rejected') then
    raise exception 'invalid decision' using errcode = '22023';
  end if;

  select * into v_row from public.age_verifications where id = p_verification_id for update;
  if not found then
    raise exception 'age verification not found' using errcode = 'P0002';
  end if;
  if v_row.status <> 'pending' then
    raise exception 'already reviewed' using errcode = '55000';
  end if;

  if p_decision = 'rejected' and coalesce(btrim(p_reject_reason), '') = '' then
    raise exception 'reject reason is required' using errcode = '22023';
  end if;

  if p_decision = 'approved' then
    select * into v_profile from public.profiles p where p.user_id = v_row.user_id for update;
    if v_profile.birth_date is null then
      raise exception 'birth date is missing' using errcode = '22023';
    end if;
    -- 18歳未満は承認できない（日本時間の今日で判定する。誕生日当日に1つ年を取る）
    if v_profile.birth_date > ((now() at time zone 'Asia/Tokyo')::date - interval '18 years')::date then
      raise exception 'user is under 18' using errcode = '22023';
    end if;
    update public.profiles p
    set age_verified_at = now(), reverification_requested_at = null
    where p.user_id = v_row.user_id;
  end if;

  update public.age_verifications av
  set status = p_decision,
      reviewed_by = p_reviewer_id,
      reviewed_at = now(),
      reject_reason = case when p_decision = 'rejected' then btrim(p_reject_reason) end
  where av.id = p_verification_id;

  return query select v_row.user_id, v_row.storage_path;
end;
$$;

-- -----------------------------------------------------------------------------
-- 申請（20261124180000_age_verification_retries.sql から）：やり直しを頼まれた人も出せる
-- -----------------------------------------------------------------------------
drop policy age_verifications_insert_own_pending on public.age_verifications;
create policy age_verifications_insert_own_pending
  on public.age_verifications for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and status = 'pending'
    and storage_path like (select auth.uid())::text || '/%'
    and selfie_path like (select auth.uid())::text || '/%'
    and selfie_path <> storage_path
    and selfie_pose is not null
    and exists (
      select 1 from public.profiles p
      where p.user_id = (select auth.uid())
        and p.status in ('onboarding', 'active', 'paused')
        and p.consented_at is not null
        and p.prefecture is not null
        and (p.age_verified_at is null or p.reverification_requested_at is not null)
    )
    and not (select r.blocked from public.age_verification_retry() r)
  );
comment on policy age_verifications_insert_own_pending on public.age_verifications is
  '本人が自分のフォルダの書類と、指定のポーズの自撮りで審査待ちとして作成（未承認か、やり直しを頼まれた人。却下が上限に達したら作れない）';

-- -----------------------------------------------------------------------------
-- メッセージの送信（20261123170000_billing.sql から）：やり直しが済むまで送れない
-- -----------------------------------------------------------------------------
drop policy messages_insert_participant_active on public.messages;
create policy messages_insert_participant_active
  on public.messages for insert to authenticated
  with check (
    sender_id = (select auth.uid())
    and exists (
      select 1 from public.matches m
      where m.id = messages.match_id
        and m.status = 'active'
        and (select auth.uid()) in (m.user_a, m.user_b)
    )
    and (select public.can_message())
    and not exists (
      select 1 from public.profiles p
      where p.user_id = (select auth.uid()) and p.reverification_requested_at is not null
    )
  );
comment on policy messages_insert_participant_active on public.messages is
  '成立中のマッチの当事者が自分名義で送る。女性か有料会員に限る。本人確認のやり直し中は送れない';

-- -----------------------------------------------------------------------------
-- 日次バッチの対象者（20261124150000_review_accounts.sql から）：やり直し中の人を外す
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
    and p.reverification_requested_at is null
    and p.prefecture in (select code from areas)
    and p.gender is not null
    and p.seeking_gender is not null
    and p.birth_date is not null
    and coalesce(r.open_reports, 0) < (select n from threshold)
    and coalesce(r.open_minor_reports, 0) = 0
    and not exists (select 1 from public.review_accounts ra where ra.user_id = p.user_id);
$$;
