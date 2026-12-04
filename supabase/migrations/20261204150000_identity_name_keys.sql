-- =============================================================================
-- サキニ：年齢確認の氏名と、氏名＋生年月日の符号で、同じ人の二重登録を見つける（設計判断 188）
-- オーナーの判断（2026-12-04）：
--   ・年齢確認の画面で、書類のとおりの姓・名を入れてもらう。運営は審査で書類と同じかを確かめ、違えば却下する
--   ・審査が済んだら（承認・却下・退会による取り下げ）、氏名は消す。承認したときだけ、氏名と生年月日から作った
--     元に戻せない符号（HMAC-SHA256）を private.identity_name_keys に残す
--   ・審査の画面は、申請の氏名と生年月日から符号を作り、同じ符号の別のアカウントを出す。運営が同じ人と確かめて
--     「すでに登録されています」（利用停止の人なら「ご利用いただけません」）で却下すると、却下の回数の上限
--     （設計判断 80）を待たずに、画面から出し直せなくする（age_verifications.blocks_retry。運営は
--     「出し直せるように戻す」で戻せる）
--   ・符号は、ふつうの退会で消す。利用停止の人の符号は、退会のあとも残して、登録し直しを止める
--     （残す期間は弁護士と決める。Notion #19）
--   符号は Web のサーバーが、DB にない鍵（ACCOUNT_SIGNAL_SECRET）で作る。DB だけが漏れても、氏名と生年月日から
--   符号を作って、登録しているかを確かめることはできない。符号を書けるのは審査の関数だけで、利用者は書けない。
--   審査用・架空の利用者・オーナーのテスト用（review_accounts）と運営者は、どちらの側でも照らし合わせない
--   （設計判断 185 と同じ。オーナーは自分の書類でテスト用アカウントを作ることがある）
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 申請の氏名（審査が済むまで）と、出し直しを止める却下か
-- -----------------------------------------------------------------------------
alter table public.age_verifications
  add column family_name text,
  add column given_name text,
  add column blocks_retry boolean not null default false,
  add constraint age_verifications_family_name_length
    check (family_name is null or char_length(family_name) between 1 and 50),
  add constraint age_verifications_given_name_length
    check (given_name is null or char_length(given_name) between 1 and 50),
  add constraint age_verifications_blocks_retry_rejected
    check (not blocks_retry or status = 'rejected');
comment on column public.age_verifications.family_name is
  '書類のとおりの姓（パスポートはローマ字）。運営が書類と照らし合わせる。審査が済んだら消す（設計判断 188）';
comment on column public.age_verifications.given_name is
  '書類のとおりの名（書類に名がない方は null）。審査が済んだら消す（設計判断 188）';
comment on column public.age_verifications.blocks_retry is
  '同じ人がすでに登録している・利用停止の人と同じ人として却下した（却下の回数の上限を待たずに、画面から出し直せなくする。設計判断 188）';
-- 利用者が申請で書ける列に、氏名を足す（出し直せなくする印は、審査の関数だけが書く）
grant insert (family_name, given_name) on public.age_verifications to authenticated;

-- 審査が済んだら（承認・却下・退会による取り下げ）、氏名を消す（書類と自撮りの画像を消すのと同じ扱い）
create or replace function private.clear_age_verification_names()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.family_name := null;
  new.given_name := null;
  return new;
end;
$$;
revoke all on function private.clear_age_verification_names() from public;

create trigger age_verifications_clear_names
  before update of status on public.age_verifications
  for each row
  when (old.status = 'pending' and new.status <> 'pending')
  execute function private.clear_age_verification_names();

-- -----------------------------------------------------------------------------
-- 氏名と生年月日の符号（審査の関数だけが書く。サーバーの関数だけが読む）
-- -----------------------------------------------------------------------------
create table private.identity_name_keys (
  verification_id uuid not null references public.age_verifications (id) on delete cascade,
  name_key text not null check (name_key ~ '^[0-9a-f]{64}$'),
  retained_at timestamptz,
  created_at timestamptz not null default now(),
  primary key (verification_id, name_key)
);
comment on table private.identity_name_keys is
  '承認した年齢確認の、氏名と生年月日から作った符号（HMAC-SHA256。元の氏名には戻せない）。同じ人の二重登録を見つけるため（設計判断 188）';
comment on column private.identity_name_keys.name_key is
  '姓と名をつなげた形と、名と姓をつなげた形の2つ（入れる順番の違いでも見つける）。作り方は apps/web/src/lib/identity-keys.ts';
comment on column private.identity_name_keys.retained_at is
  '利用停止の人が退会した時刻。登録し直しを止めるため、退会のあとも残している（残す期間は弁護士と決める。Notion #19）';
create index identity_name_keys_name_key_idx on private.identity_name_keys (name_key);

-- 退会したら消す。利用停止の人は、登録し直しを止めるため残す（退会は profiles を消さず、状態を deleted にする）
create or replace function private.handle_identity_name_keys_on_withdrawal()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.status = 'banned' then
    update private.identity_name_keys k
    set retained_at = now()
    from public.age_verifications av
    where av.id = k.verification_id and av.user_id = new.user_id and k.retained_at is null;
  else
    delete from private.identity_name_keys k
    using public.age_verifications av
    where av.id = k.verification_id and av.user_id = new.user_id;
  end if;
  return null;
end;
$$;
revoke all on function private.handle_identity_name_keys_on_withdrawal() from public;

create trigger profiles_identity_name_keys_on_withdrawal
  after update of status on public.profiles
  for each row
  when (new.status = 'deleted' and old.status <> 'deleted')
  execute function private.handle_identity_name_keys_on_withdrawal();

-- -----------------------------------------------------------------------------
-- 審査の画面：申請の符号と同じ符号の、別のアカウント（service role だけ）
--   p_verification_ids と p_name_keys は同じ順番の組（1つの申請に符号が2つあれば、申請の ID を2回並べる）。
--   matched_status：registered（利用できるアカウント）・unavailable（利用停止。退会したあとに残した分も）
-- -----------------------------------------------------------------------------
create or replace function public.age_verification_name_matches(
  p_verification_ids uuid[],
  p_name_keys text[]
)
returns table (verification_id uuid, matched_user_id uuid, matched_status text)
language sql
stable
security definer
set search_path = ''
as $$
  with mine as (
    select q.verification_id, av.user_id, q.name_key
    from unnest(p_verification_ids, p_name_keys) as q(verification_id, name_key)
    join public.age_verifications av on av.id = q.verification_id
  ),
  hits as (
    select m.verification_id,
           o.user_id as matched_user_id,
           case when k.retained_at is not null or p.status = 'banned' then 'unavailable'
                else 'registered' end as matched_status
    from mine m
    join private.identity_name_keys k on k.name_key = m.name_key
    join public.age_verifications o on o.id = k.verification_id
    join public.profiles p on p.user_id = o.user_id
    join auth.users ou on ou.id = o.user_id
    join auth.users mu on mu.id = m.user_id
    where o.user_id <> m.user_id
      and (k.retained_at is not null or p.status <> 'deleted')
      and coalesce(ou.raw_app_meta_data ->> 'role', '') <> 'operator'
      and coalesce(mu.raw_app_meta_data ->> 'role', '') <> 'operator'
      and not exists (
        select 1 from public.review_accounts ra where ra.user_id in (m.user_id, o.user_id)
      )
  )
  select distinct on (h.verification_id, h.matched_user_id)
         h.verification_id, h.matched_user_id, h.matched_status
  from hits h
  order by h.verification_id, h.matched_user_id, (h.matched_status = 'unavailable') desc;
$$;
comment on function public.age_verification_name_matches(uuid[], text[]) is
  '年齢確認の審査の画面で、氏名と生年月日の符号が同じ別のアカウントを返す（設計判断 188。運営の画面だけ）';
revoke all on function public.age_verification_name_matches(uuid[], text[]) from public, anon, authenticated;
grant execute on function public.age_verification_name_matches(uuid[], text[]) to service_role;

-- -----------------------------------------------------------------------------
-- 審査（前の版は 20261124200000_reverification.sql）：
--   ・承認したら、氏名と生年月日の符号を残す（審査の画面と同じ生年月日で作った符号だけ）
--   ・同じ人の登録として却下したら、出し直せなくする（p_block_retry）
--   引数が増えるので、前の版を消してから作り直す（同じ名前の関数が2つあると、API から呼び分けられない）
-- -----------------------------------------------------------------------------
drop function public.review_age_verification(uuid, uuid, public.review_status, text);
create function public.review_age_verification(
  p_verification_id uuid,
  p_reviewer_id uuid,
  p_decision public.review_status,
  p_reject_reason text default null,
  p_block_retry boolean default false,
  p_name_keys text[] default null,
  p_name_birth_date date default null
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
  if p_block_retry and p_decision <> 'rejected' then
    raise exception 'only a rejection blocks retries' using errcode = '22023';
  end if;
  if p_name_keys is not null and p_decision <> 'approved' then
    raise exception 'name keys are kept only on approval' using errcode = '22023';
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
    -- 符号は、承認する生年月日で作ったものだけを残す
    if p_name_keys is not null and p_name_birth_date is distinct from v_profile.birth_date then
      raise exception 'birth date changed' using errcode = '22023';
    end if;
    update public.profiles p
    set age_verified_at = now(), reverification_requested_at = null
    where p.user_id = v_row.user_id;
    insert into private.identity_name_keys (verification_id, name_key)
    select p_verification_id, k from unnest(coalesce(p_name_keys, '{}'::text[])) as k
    on conflict do nothing;
  end if;

  -- 氏名は、トリガー（private.clear_age_verification_names）が消す
  update public.age_verifications av
  set status = p_decision,
      reviewed_by = p_reviewer_id,
      reviewed_at = now(),
      reject_reason = case when p_decision = 'rejected' then btrim(p_reject_reason) end,
      blocks_retry = (p_decision = 'rejected' and p_block_retry)
  where av.id = p_verification_id;

  return query select v_row.user_id, v_row.storage_path;
end;
$$;
comment on function public.review_age_verification(uuid, uuid, public.review_status, text, boolean, text[], date) is
  '年齢確認の承認・却下（運営）。承認で氏名と生年月日の符号を残し、同じ人の登録としての却下で出し直せなくする（設計判断 188）';
revoke all on function public.review_age_verification(uuid, uuid, public.review_status, text, boolean, text[], date)
  from public, anon, authenticated;
grant execute on function public.review_age_verification(uuid, uuid, public.review_status, text, boolean, text[], date)
  to service_role;

-- -----------------------------------------------------------------------------
-- 出し直しの状況（前の版は 20261124180000_age_verification_retries.sql）：
--   同じ人の登録として却下されたら、回数を待たずに出し直せない（運営が戻した時刻より後の却下だけを数える）
-- -----------------------------------------------------------------------------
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
  select u.id, c.rejections, s.max_rejections, c.rejections >= s.max_rejections or c.blocking > 0
  from unnest(p_user_ids) as u(id)
  cross join s
  left join public.profiles p on p.user_id = u.id
  cross join lateral (
    select count(*)::integer as rejections,
           (count(*) filter (where a.blocks_retry))::integer as blocking
    from public.age_verifications a
    where a.user_id = u.id
      and a.status = 'rejected'
      and a.reviewed_at > coalesce(p.age_retry_reset_at, '-infinity'::timestamptz)
  ) c;
$$;
comment on function public.age_verification_retries(uuid[]) is
  '利用者ごとの、年齢確認の却下の回数と上限、出し直せないか（上限に達したか、同じ人の登録として却下された。設計判断 80・188）';

-- -----------------------------------------------------------------------------
-- 申請（前の版は 20261124200000_reverification.sql）：書類のとおりの氏名がなければ作れない
-- （API を通さずに出して、氏名の照らし合わせを避けることを防ぐ）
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
    and family_name is not null
    and not blocks_retry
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
  '本人が自分のフォルダの書類と、指定のポーズの自撮りと、書類のとおりの氏名で審査待ちとして作成（未承認か、やり直しを頼まれた人。出し直せない人は作れない）';
