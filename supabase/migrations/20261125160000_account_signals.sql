-- =============================================================================
-- サキニ：不正な複数アカウントを見つける（Notion #57・設計判断 100）
--   端末（Android の端末 ID）と通信元（IP アドレス）を、元に戻せない形（鍵付きのハッシュ HMAC-SHA256。
--   鍵はサーバーだけが持つ）で残し、同じものを使う別々のアカウントを運営の画面に出す。
--   紹介した人と招待された人が、端末か通信元を分け合っていたら、紹介の特典を渡さずに止める（held）。
--   運営が確かめて、渡すか取り消す。記録はサーバー（service role）だけが書き、退会で消し、
--   180日使われなければ消す（運営への通知のタスクが1時間ごとに prune_account_signals を呼ぶ）
-- =============================================================================

create table public.account_signals (
  user_id uuid not null references public.profiles (user_id) on delete cascade,
  kind text not null check (kind in ('device', 'ip')),
  signal_hash text not null check (signal_hash ~ '^[0-9a-f]{64}$'),
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  seen_count integer not null default 1,
  primary key (user_id, kind, signal_hash)
);
comment on table public.account_signals is
  '端末（device）と通信元（ip）の、鍵付きのハッシュ。同じものを使う別々のアカウントを見つけるため（設計判断 100）';
create index account_signals_hash_idx on public.account_signals (kind, signal_hash);

alter table public.account_signals enable row level security;
revoke all on public.account_signals from anon, authenticated;
grant select, insert, update, delete on public.account_signals to service_role;

-- 記録する（同じものは、最後に見た時刻と回数を更新する）
create or replace function public.record_account_signal(p_user_id uuid, p_kind text, p_hash text)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.account_signals as s (user_id, kind, signal_hash)
  values (p_user_id, p_kind, p_hash)
  on conflict (user_id, kind, signal_hash) do update
    set last_seen_at = now(), seen_count = s.seen_count + 1;
$$;
revoke all on function public.record_account_signal(uuid, text, text) from public, anon, authenticated;
grant execute on function public.record_account_signal(uuid, text, text) to service_role;

-- 長く使われていない記録を消す（既定180日。30日より短くはしない）。消した数を返す
create or replace function public.prune_account_signals(p_days integer default 180)
returns integer
language sql
security definer
set search_path = ''
as $$
  with gone as (
    delete from public.account_signals
    where last_seen_at < now() - make_interval(days => greatest(coalesce(p_days, 180), 30))
    returning 1
  )
  select count(*)::integer from gone;
$$;
revoke all on function public.prune_account_signals(integer) from public, anon, authenticated;
grant execute on function public.prune_account_signals(integer) to service_role;

-- 2人が分け合う端末・通信元の種類（なければ空）
create or replace function private.shared_signal_kinds(p_a uuid, p_b uuid)
returns text[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(array_agg(distinct a.kind order by a.kind), '{}')
  from public.account_signals a
  join public.account_signals b on b.kind = a.kind and b.signal_hash = a.signal_hash
  where a.user_id = p_a and b.user_id = p_b;
$$;
revoke all on function private.shared_signal_kinds(uuid, uuid) from public;

-- -----------------------------------------------------------------------------
-- 紹介を止める（held）・取り消す（canceled）
-- -----------------------------------------------------------------------------
alter table public.referrals drop constraint referrals_status_check;
alter table public.referrals add constraint referrals_status_check
  check (status in ('pending', 'qualified', 'held', 'canceled'));
alter table public.referrals add column held_at timestamptz, add column held_reason text;
comment on column public.referrals.held_reason is
  '特典を止めた理由（紹介した人と分け合っていたもの。device・ip をカンマでつなぐ）';

-- 紹介の成立（前の版は 20261123220000_photo_optional.sql。端末と通信元の確かめを足した）
create or replace function private.qualify_referral(p_invitee uuid, p_release boolean)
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
  v_shared text[];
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

  -- 紹介した人と端末か通信元を分け合っていたら、特典を渡さずに止める（運営が確かめて渡すか取り消す）。
  -- 運営が渡すと決めたとき（p_release）は確かめない
  if not p_release then
    v_shared := private.shared_signal_kinds(p_invitee, v_ref.inviter_id);
    if cardinality(v_shared) > 0 then
      update public.referrals
      set status = 'held', held_at = now(), held_reason = array_to_string(v_shared, ',')
      where invitee_id = p_invitee;
      return;
    end if;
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
revoke all on function private.qualify_referral(uuid, boolean) from public;

-- これまでどおり、1つ目の引数だけで呼べる（年齢確認の承認のトリガー）
create or replace function private.qualify_referral(p_invitee uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.qualify_referral(p_invitee, false);
end;
$$;
revoke all on function private.qualify_referral(uuid) from public;

-- 運営が確かめて、止めた紹介の特典を渡す。渡したら 'qualified'（条件を満たさなくなっていれば 'pending' のまま）
create or replace function public.admin_release_referral(p_invitee uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_status text;
begin
  update public.referrals set status = 'pending'
  where invitee_id = p_invitee and status = 'held';
  if not found then
    return null;
  end if;
  perform private.qualify_referral(p_invitee, true);
  select status into v_status from public.referrals where invitee_id = p_invitee;
  return v_status;
end;
$$;
revoke all on function public.admin_release_referral(uuid) from public, anon, authenticated;
grant execute on function public.admin_release_referral(uuid) to service_role;

-- 運営が確かめて、止めた紹介を取り消す（特典は渡さない）
create or replace function public.admin_cancel_referral(p_invitee uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.referrals set status = 'canceled'
  where invitee_id = p_invitee and status = 'held';
  return found;
end;
$$;
revoke all on function public.admin_cancel_referral(uuid) from public, anon, authenticated;
grant execute on function public.admin_cancel_referral(uuid) to service_role;

-- 運営の画面：直近 p_days 日に使われた端末・通信元のうち、2人以上が分け合うもの（多い順に200件まで）
create or replace function public.admin_shared_signals(p_days integer default 90)
returns table (
  kind text,
  group_key text,
  user_ids uuid[],
  users integer,
  last_seen_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select s.kind,
         left(s.signal_hash, 8),
         array_agg(distinct s.user_id order by s.user_id),
         count(distinct s.user_id)::integer,
         max(s.last_seen_at)
  from public.account_signals s
  where s.last_seen_at >= now() - make_interval(days => least(greatest(coalesce(p_days, 90), 1), 365))
  group by s.kind, s.signal_hash
  having count(distinct s.user_id) >= 2
  order by s.kind, count(distinct s.user_id) desc, max(s.last_seen_at) desc
  limit 200;
$$;
revoke all on function public.admin_shared_signals(integer) from public, anon, authenticated;
grant execute on function public.admin_shared_signals(integer) to service_role;

-- -----------------------------------------------------------------------------
-- 退会：端末と通信元の記録も消す（前の版は 20261125130000_feedback.sql。最後の削除だけを足した）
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
end;
$$;

revoke all on function public.purge_user_data(uuid) from public, anon, authenticated;
grant execute on function public.purge_user_data(uuid) to service_role;
