-- =============================================================================
-- さがすの1日の人数とログインボーナス（オーナーの判断 2026-11-26。設計判断 123）
--
-- * 無料で1日に選べる人数を3人にする（plan_limits.daily_picks。日本時間の0時に戻る）
-- * ログインボーナス：その日（日本時間）に初めて Web かアプリを開くと、さがすで選べる人数が
--   plan_limits.daily_bonus_picks（1人）分たまる。たまるのは plan_limits.max_bonus_picks（7人分）まで。
--   1日の人数を使い切ったあとに使う。付けるのは、さがすを使える人（さがすに出ている・利用中など）だけ
-- * 利用者は表を直接読み書きできない。security definer の関数が、本人（auth.uid()）の分だけを扱う
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1日に選べる人数（無料は3人）と、ログインボーナスの量と上限
-- -----------------------------------------------------------------------------
update public.plan_limits set daily_picks = 3 where plan = 'free';
alter table public.plan_limits alter column daily_picks set default 3;

alter table public.plan_limits
  add column daily_bonus_picks integer not null default 1 check (daily_bonus_picks >= 0),
  add column max_bonus_picks integer not null default 7 check (max_bonus_picks >= 0);
comment on column public.plan_limits.daily_bonus_picks is
  'ログインボーナスで、1日に1回たまる「さがす」の人数（日本時間の0時に戻る。設計判断 123）';
comment on column public.plan_limits.max_bonus_picks is
  'ログインボーナスでたまる「さがす」の人数の上限（設計判断 123）';

-- -----------------------------------------------------------------------------
-- ログインボーナスの残り（1人1行）
-- -----------------------------------------------------------------------------
create table public.discover_bonuses (
  user_id uuid primary key references public.profiles (user_id) on delete cascade,
  balance integer not null default 0 check (balance >= 0),
  -- 最後にボーナスを付けた日（日本時間）。同じ日には1回だけ付ける
  granted_on date not null,
  updated_at timestamptz not null default now()
);
comment on table public.discover_bonuses is
  'さがすのログインボーナスの残り（設計判断 123）。利用者は直接読み書きできない（関数が本人の分だけを扱う）';

alter table public.discover_bonuses enable row level security;
-- Supabase は新しいテーブルを anon・authenticated に開けるので閉じる（読み書きは関数とバッチだけ）
revoke all on public.discover_bonuses from anon, authenticated;
grant all on public.discover_bonuses to service_role;

-- -----------------------------------------------------------------------------
-- ログインボーナスを付ける（Web とアプリが、ホームとさがすを開いたときに呼ぶ）。
-- その日（日本時間）に初めて呼んだときだけ、上限まで足す。さがすを使えない人には付けない
-- 返す値：granted（今回たまったか）・bonus_picks（残り）・max_bonus_picks（上限）
-- -----------------------------------------------------------------------------
create function public.claim_discover_bonus()
returns table (granted boolean, bonus_picks integer, max_bonus_picks integer)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_user uuid := (select auth.uid());
  v_today date := (now() at time zone 'Asia/Tokyo')::date;
  v_add integer;
  v_max integer;
  v_eligible boolean;
  v_old integer;
  v_last date;
  v_new integer;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  -- 選ぶ（create_pick）と同じ鍵：残りを同時に足し引きしても、数がずれない
  perform pg_advisory_xact_lock(hashtextextended('picks:' || v_user::text, 0));

  select pl.daily_bonus_picks, pl.max_bonus_picks,
         p.discoverable and public.discover_member(p.user_id)
  into v_add, v_max, v_eligible
  from public.profiles p
  join public.plan_limits pl on pl.plan = p.plan
  where p.user_id = v_user;
  if not found then
    return query select false, 0, 0;
    return;
  end if;

  select b.balance, b.granted_on into v_old, v_last
  from public.discover_bonuses b
  where b.user_id = v_user;
  v_old := coalesce(v_old, 0);

  if not v_eligible or (v_last is not null and v_last >= v_today) then
    return query select false, v_old, v_max;
    return;
  end if;

  -- 上限を超えて足さない（上限より多く持っているとき（上限を下げたときなど）は、そのまま）
  v_new := greatest(v_old, least(v_old + v_add, v_max));
  insert into public.discover_bonuses (user_id, balance, granted_on)
  values (v_user, v_new, v_today)
  on conflict (user_id) do update
    set balance = excluded.balance, granted_on = excluded.granted_on, updated_at = now();
  return query select v_new > v_old, v_new, v_max;
end;
$$;
revoke all on function public.claim_discover_bonus() from public, anon;
grant execute on function public.claim_discover_bonus() to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 本人の状態（前の版は 20261126110000_discover.sql）：ログインボーナスの残りと上限を足す
-- -----------------------------------------------------------------------------
drop function public.discover_status();
create function public.discover_status()
returns table (
  status public.profile_status,
  eligible boolean,
  listed boolean,
  prepared boolean,
  daily_picks integer,
  picks_today integer,
  bonus_picks integer,
  max_bonus_picks integer
)
language sql
stable
security definer
set search_path = ''
as $$
  select p.status,
         public.discover_member(p.user_id),
         p.discoverable,
         exists (select 1 from public.discover_lists dl where dl.user_id = p.user_id),
         pl.daily_picks,
         (select count(*)::int from public.picks k
          where k.picker_id = p.user_id and k.created_at >= public.jst_day_start()),
         coalesce((select b.balance from public.discover_bonuses b where b.user_id = p.user_id), 0),
         pl.max_bonus_picks
  from public.profiles p
  join public.plan_limits pl on pl.plan = p.plan
  where p.user_id = (select auth.uid());
$$;
revoke all on function public.discover_status() from public, anon;
grant execute on function public.discover_status() to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- お相手を選ぶ（前の版は 20261126110000_discover.sql）：1日の人数を使い切ったら、ログインボーナスを使う
--   42501：さがすを使えない／P0002：今は選べない人／23505：選んで会話を待っている／54000：今日はもう選べない
-- 返す値：picks_left（今日の残り。ボーナスを除く）・bonus_picks（ボーナスの残り）
-- -----------------------------------------------------------------------------
drop function public.create_pick(uuid);
create function public.create_pick(p_target_id uuid)
returns table (pick_id uuid, picks_left integer, bonus_picks integer)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_user uuid := (select auth.uid());
  v_daily integer;
  v_used integer;
  v_bonus integer;
  v_id uuid;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  -- 同じ人の「選ぶ」を1回ずつ数える（同時に押しても、1日に選べる人数とボーナスを超えない）
  perform pg_advisory_xact_lock(hashtextextended('picks:' || v_user::text, 0));

  select pl.daily_picks
  into v_daily
  from public.profiles p
  join public.plan_limits pl on pl.plan = p.plan
  where p.user_id = v_user and p.discoverable and public.discover_member(p.user_id);
  if not found then
    raise exception 'discover is not available' using errcode = '42501';
  end if;

  if not exists (select 1 from public.discover_visible(v_user) d where d.user_id = p_target_id) then
    raise exception 'target is not available' using errcode = 'P0002';
  end if;

  if exists (
    select 1 from public.picks k
    where k.picker_id = v_user and k.target_id = p_target_id and k.status = 'queued'
  ) then
    raise exception 'already picked' using errcode = '23505';
  end if;

  select count(*)::int into v_used
  from public.picks k
  where k.picker_id = v_user and k.created_at >= public.jst_day_start();
  if v_used >= v_daily then
    -- 今日の人数を使い切ったら、ログインボーナスを1人分使う
    update public.discover_bonuses b
    set balance = b.balance - 1, updated_at = now()
    where b.user_id = v_user and b.balance > 0
    returning b.balance into v_bonus;
    if not found then
      raise exception 'daily pick limit reached' using errcode = '54000';
    end if;
  else
    v_bonus := coalesce((select b.balance from public.discover_bonuses b where b.user_id = v_user), 0);
  end if;

  insert into public.picks (picker_id, target_id) values (v_user, p_target_id)
  returning id into v_id;
  return query select v_id, greatest(v_daily - v_used - 1, 0), v_bonus;
end;
$$;
revoke all on function public.create_pick(uuid) from public, anon;
grant execute on function public.create_pick(uuid) to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 退会（前の版は 20261126110000_discover.sql）：ログインボーナスの残りも消す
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
end;
$$;

revoke all on function public.purge_user_data(uuid) from public, anon, authenticated;
grant execute on function public.purge_user_data(uuid) to service_role;
