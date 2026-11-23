-- =============================================================================
-- 顔認証（本人確認）：年齢確認の書類と一緒に、指定のポーズの自撮りを提出してもらい、運営が目視で照合する
--   * ポーズはサーバーが選ぶ（selfie_challenges）。利用者は選べないので、手元の写真の使い回しを防げる
--   * 自撮りは書類と同じ非公開バケット id-documents の本人フォルダに置き、審査が済んだら削除する
--   * 後で外部の本人確認サービス（eKYC）に替えるときも、審査の記録（age_verifications）はそのまま使う
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 自撮りのポーズの指定（1人1件。提出すると消え、却下の後は新しいポーズを出す）
-- ポーズの種類は packages/shared/src/face-check.ts の SELFIE_POSES と合わせる
-- -----------------------------------------------------------------------------
create table public.selfie_challenges (
  user_id uuid primary key references public.profiles (user_id) on delete cascade,
  pose text not null check (pose in ('peace', 'thumbs_up', 'open_palm', 'index_up', 'point_cheek')),
  issued_at timestamptz not null default now()
);
comment on table public.selfie_challenges is '顔認証の自撮りで指定したポーズ。年齢確認を申請すると age_verifications.selfie_pose に写して消す';

alter table public.selfie_challenges enable row level security;
grant select on public.selfie_challenges to authenticated;

create policy selfie_challenges_select_own
  on public.selfie_challenges for select to authenticated
  using (user_id = (select auth.uid()));
comment on policy selfie_challenges_select_own on public.selfie_challenges is '本人のみ参照（作成と削除は関数とトリガーで行う）';

-- 本人のポーズを返す（まだなければ、ランダムに選んで作る。申請するまでは同じポーズのまま）
create or replace function public.issue_selfie_pose()
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_pose text;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;

  insert into public.selfie_challenges (user_id, pose)
  values (
    v_user,
    (array['peace', 'thumbs_up', 'open_palm', 'index_up', 'point_cheek'])[1 + floor(random() * 5)::integer]
  )
  on conflict (user_id) do nothing;

  select c.pose into v_pose from public.selfie_challenges c where c.user_id = v_user;
  return v_pose;
end;
$$;
revoke all on function public.issue_selfie_pose() from public, anon;
grant execute on function public.issue_selfie_pose() to authenticated;

-- -----------------------------------------------------------------------------
-- 年齢確認の申請に、自撮りのパスとポーズを持たせる
-- -----------------------------------------------------------------------------
alter table public.age_verifications
  add column selfie_path text,
  add column selfie_pose text;
comment on column public.age_verifications.selfie_path is '顔認証の自撮り（非公開バケット id-documents 内のパス）。審査が済んだら画像を削除して null にする';
comment on column public.age_verifications.selfie_pose is '自撮りで指定したポーズ（申請のときに selfie_challenges から写す）';

grant insert (selfie_path) on public.age_verifications to authenticated;

-- 申請のときに、指定したポーズを写す（利用者が送った値は使わない）
create or replace function private.copy_selfie_pose()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.selfie_pose := (select c.pose from public.selfie_challenges c where c.user_id = new.user_id);
  return new;
end;
$$;
revoke all on function private.copy_selfie_pose() from public;

create trigger age_verifications_copy_selfie_pose
  before insert on public.age_verifications
  for each row execute function private.copy_selfie_pose();

-- 申請したら、ポーズの指定を消す（却下されて出し直すときは、新しいポーズにする）
create or replace function private.clear_selfie_challenge()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.selfie_challenges where user_id = new.user_id;
  return null;
end;
$$;
revoke all on function private.clear_selfie_challenge() from public;

create trigger age_verifications_clear_selfie_challenge
  after insert on public.age_verifications
  for each row execute function private.clear_selfie_challenge();

-- 利用者が申請を作るときは、自分のフォルダの自撮りと、指定のポーズが要る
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
        and p.age_verified_at is null
    )
  );
comment on policy age_verifications_insert_own_pending on public.age_verifications is '本人が自分のフォルダの書類と、指定のポーズの自撮りで審査待ちとして作成';

-- -----------------------------------------------------------------------------
-- 退会：自撮りの画像も消す（20261123132000_functions.sql の purge_user_data に自撮りを足す）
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
end;
$$;

revoke all on function public.purge_user_data(uuid) from public, anon, authenticated;
grant execute on function public.purge_user_data(uuid) to service_role;
