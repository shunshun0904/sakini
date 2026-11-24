-- =============================================================================
-- 年齢確認の出し直しの上限（設計判断 80）
-- オーナーの判断（2026-11-24）：3回却下されたら、画面からの出し直しを止め、お問い合わせへ案内する。
-- 運営が個別に確かめ、必要なら profiles.age_retry_reset_at を今の時刻にして、出し直せるように戻す
-- （それより前の却下は数えない）。他人の書類を試し続けることを防ぐ
-- =============================================================================

insert into public.service_settings (key, value, description)
values ('age_verification_max_rejections', '3',
        '年齢確認がこの回数却下されたら、画面からの出し直しを止め、お問い合わせへ案内する')
on conflict (key) do nothing;

alter table public.profiles add column age_retry_reset_at timestamptz;
comment on column public.profiles.age_retry_reset_at is
  '運営が年齢確認の出し直しを認めた時刻。これより後の却下だけを数える（設計判断 80）';

-- 利用者ごとの、出し直しの状況（運営の審査の画面と、却下のメールの出し分けで使う。service role だけ）
create or replace function public.age_verification_retries(p_user_ids uuid[])
returns table (user_id uuid, rejections integer, max_rejections integer, blocked boolean)
language sql
stable
security definer
set search_path = ''
as $$
  with s as (
    select coalesce((select (value #>> '{}')::int from public.service_settings
                     where key = 'age_verification_max_rejections'), 3) as max_rejections
  )
  select u.id, c.rejections, s.max_rejections, c.rejections >= s.max_rejections
  from unnest(p_user_ids) as u(id)
  cross join s
  left join public.profiles p on p.user_id = u.id
  cross join lateral (
    select count(*)::integer as rejections
    from public.age_verifications a
    where a.user_id = u.id
      and a.status = 'rejected'
      and a.reviewed_at > coalesce(p.age_retry_reset_at, '-infinity'::timestamptz)
  ) c;
$$;
comment on function public.age_verification_retries(uuid[]) is
  '利用者ごとの、年齢確認の却下の回数と上限（設計判断 80。運営の画面と審査の API で使う）';
revoke all on function public.age_verification_retries(uuid[]) from public, anon, authenticated;
grant execute on function public.age_verification_retries(uuid[]) to service_role;

-- ログイン中の本人の、出し直しの状況（画面の出し分けと、申請の RLS で使う）
create or replace function public.age_verification_retry()
returns table (rejections integer, max_rejections integer, blocked boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select r.rejections, r.max_rejections, r.blocked
  from public.age_verification_retries(array[(select auth.uid())]) r;
$$;
comment on function public.age_verification_retry() is
  'ログイン中の本人の、年齢確認の却下の回数と上限（設計判断 80）';
revoke all on function public.age_verification_retry() from public, anon;
grant execute on function public.age_verification_retry() to authenticated;

-- 申請（20261123210000_face_check.sql から、出し直しの上限を足す）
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
    and not (select r.blocked from public.age_verification_retry() r)
  );
comment on policy age_verifications_insert_own_pending on public.age_verifications is
  '本人が自分のフォルダの書類と、指定のポーズの自撮りで審査待ちとして作成（却下が上限に達したら作れない）';
