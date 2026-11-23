-- =============================================================================
-- 友だち紹介
--   招待コード（1人1つ）→ 招待された人が登録時にコードを使う（referrals）
--   → 招待された人の年齢確認が済む（女性は顔写真の承認も）と紹介が成立し、両方に特典（referral_rewards）
-- 特典（どちらもサービス自体の値引き・増量の形）：
--   女性以外：1か月無料（free_month）。有料会員なら Stripe の残高で次の請求から値引き、
--             まだ有料会員でなければ、申し込むときの無料期間にする（Web のサーバーが適用する）
--   女性　　：30日間、毎晩のAIの会話が1回増える（ai_bonus）。ワーカーが日次バッチで使う
-- 紹介した人が受け取れる特典は、1か月（日本時間）に5人分まで。
-- =============================================================================

-- -----------------------------------------------------------------------------
-- テーブル
-- -----------------------------------------------------------------------------
create table public.referral_codes (
  user_id uuid primary key references public.profiles (user_id) on delete cascade,
  code text not null unique check (code ~ '^[A-Z0-9]{8}$'),
  created_at timestamptz not null default now()
);
comment on table public.referral_codes is '招待コード（1人1つ。紹介リンク /invite/<コード> に使う）';

create table public.referrals (
  invitee_id uuid primary key references public.profiles (user_id) on delete cascade,
  inviter_id uuid not null references public.profiles (user_id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'qualified')),
  inviter_rewarded boolean,
  created_at timestamptz not null default now(),
  qualified_at timestamptz,
  check (invitee_id <> inviter_id)
);
comment on table public.referrals is
  '紹介（招待された人1人につき1行）。成立は招待された人の年齢確認（女性は顔写真の承認も）。inviter_rewarded は成立時に紹介した人へ特典を渡したか（月の上限や利用停止で渡さないことがある）';
create index referrals_inviter_idx on public.referrals (inviter_id);

create table public.referral_rewards (
  id uuid primary key default gen_random_uuid(),
  invitee_id uuid not null,
  user_id uuid not null references public.profiles (user_id) on delete cascade,
  role text not null check (role in ('inviter', 'invitee')),
  kind text not null check (kind in ('free_month', 'ai_bonus')),
  status text not null default 'pending' check (status in ('pending', 'applied', 'canceled')),
  ai_bonus_until timestamptz,
  checkout_session_id text,
  reserved_at timestamptz,
  stripe_reference text,
  applied_at timestamptz,
  created_at timestamptz not null default now(),
  unique (invitee_id, role),
  check ((kind = 'ai_bonus') = (ai_bonus_until is not null))
);
comment on table public.referral_rewards is
  '紹介の特典（1つの紹介につき、紹介した人と招待された人の最大2行）。free_month は Web のサーバーが Stripe に適用する（checkout_session_id は申し込み中の予約、stripe_reference は適用した残高取引やサブスクリプション）。ai_bonus は ai_bonus_until まで毎晩の会話が1回増える';
create index referral_rewards_user_idx on public.referral_rewards (user_id, kind, status);
create index referral_rewards_inviter_month_idx on public.referral_rewards (user_id, created_at)
  where role = 'inviter';

-- -----------------------------------------------------------------------------
-- 行単位のアクセス制御：本人の分を読むだけ。書くのは関数とサーバー（service role）
-- -----------------------------------------------------------------------------
alter table public.referral_codes enable row level security;
alter table public.referrals enable row level security;
alter table public.referral_rewards enable row level security;

grant select on public.referral_codes, public.referrals, public.referral_rewards to authenticated;
grant all on public.referral_codes, public.referrals, public.referral_rewards to service_role;

create policy referral_codes_select_own
  on public.referral_codes for select to authenticated
  using (user_id = (select auth.uid()));
comment on policy referral_codes_select_own on public.referral_codes is '本人の招待コードだけ読める';

create policy referrals_select_party
  on public.referrals for select to authenticated
  using (inviter_id = (select auth.uid()) or invitee_id = (select auth.uid()));
comment on policy referrals_select_party on public.referrals is
  '紹介した人と招待された人だけ読める（相手の名前などはここからは分からない）';

create policy referral_rewards_select_own
  on public.referral_rewards for select to authenticated
  using (user_id = (select auth.uid()));
comment on policy referral_rewards_select_own on public.referral_rewards is '本人の特典だけ読める';

-- -----------------------------------------------------------------------------
-- 招待コード：なければ作って返す（読み間違えやすい文字 I・O・0・1 は使わない）
-- -----------------------------------------------------------------------------
create or replace function public.my_referral_code()
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_code text;
  v_bytes bytea;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.profiles where user_id = v_uid and status not in ('banned', 'deleted')
  ) then
    raise exception 'profile not available' using errcode = '42501';
  end if;

  select code into v_code from public.referral_codes where user_id = v_uid;
  if v_code is not null then
    return v_code;
  end if;

  loop
    v_bytes := extensions.gen_random_bytes(8);
    v_code := '';
    for i in 0..7 loop
      v_code := v_code || substr(v_alphabet, 1 + (get_byte(v_bytes, i) % 32), 1);
    end loop;
    begin
      insert into public.referral_codes (user_id, code) values (v_uid, v_code);
      return v_code;
    exception when unique_violation then
      -- 同じ人が同時に作ったときは、先にできたコードを返す。別の人と重なったら作り直す
      select code into v_code from public.referral_codes where user_id = v_uid;
      if v_code is not null then
        return v_code;
      end if;
    end;
  end loop;
end;
$$;
revoke all on function public.my_referral_code() from public, anon;
grant execute on function public.my_referral_code() to authenticated;

-- 招待リンクの画面で、コードが使えるかだけを返す（紹介した人は明かさない）
create or replace function public.referral_code_is_valid(p_code text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.referral_codes rc
    join public.profiles p on p.user_id = rc.user_id
    where rc.code = upper(trim(p_code)) and p.status not in ('banned', 'deleted')
  );
$$;
revoke all on function public.referral_code_is_valid(text) from public;
grant execute on function public.referral_code_is_valid(text) to anon, authenticated;

-- -----------------------------------------------------------------------------
-- 招待コードを使う（招待された人が、年齢確認が済む前に1回だけ）
-- 返す値：claimed（使えた）、already（すでに招待を受けている）、invalid（コードがない・使えない）、
--        self（自分のコード）、too_late（年齢確認の後）、unavailable（利用できない状態）
-- -----------------------------------------------------------------------------
create or replace function public.claim_referral(p_code text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_profile public.profiles%rowtype;
  v_inviter uuid;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  select * into v_profile from public.profiles where user_id = v_uid;
  if not found or v_profile.status in ('banned', 'deleted') then
    return 'unavailable';
  end if;
  if exists (select 1 from public.referrals where invitee_id = v_uid) then
    return 'already';
  end if;
  if v_profile.age_verified_at is not null then
    return 'too_late';
  end if;

  select rc.user_id into v_inviter
  from public.referral_codes rc
  join public.profiles p on p.user_id = rc.user_id
  where rc.code = upper(trim(p_code)) and p.status not in ('banned', 'deleted');
  if v_inviter is null then
    return 'invalid';
  end if;
  if v_inviter = v_uid then
    return 'self';
  end if;

  insert into public.referrals (invitee_id, inviter_id)
  values (v_uid, v_inviter)
  on conflict (invitee_id) do nothing;
  return 'claimed';
end;
$$;
revoke all on function public.claim_referral(text) from public, anon;
grant execute on function public.claim_referral(text) to authenticated;

-- -----------------------------------------------------------------------------
-- 紹介の成立と特典（トリガーから呼ぶ）
-- -----------------------------------------------------------------------------
create or replace function private.grant_referral_reward(
  p_invitee uuid,
  p_user uuid,
  p_role text,
  p_gender public.gender
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_until timestamptz;
begin
  if p_gender = 'female' then
    -- 30日間、毎晩のAIの会話が1回増える。すでに特典の期間中なら、その終わりから延ばす
    select max(ai_bonus_until) into v_until
    from public.referral_rewards
    where user_id = p_user and kind = 'ai_bonus' and status = 'applied';
    insert into public.referral_rewards
      (invitee_id, user_id, role, kind, status, ai_bonus_until, applied_at)
    values
      (p_invitee, p_user, p_role, 'ai_bonus', 'applied',
       greatest(coalesce(v_until, now()), now()) + interval '30 days', now())
    on conflict (invitee_id, role) do nothing;
  else
    -- 1か月無料。Stripe への適用は Web のサーバーが行う
    insert into public.referral_rewards (invitee_id, user_id, role, kind)
    values (p_invitee, p_user, p_role, 'free_month')
    on conflict (invitee_id, role) do nothing;
  end if;
end;
$$;
revoke all on function private.grant_referral_reward(uuid, uuid, text, public.gender) from public;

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
  -- 女性は顔写真の承認まで成立しない（お相手探しの対象になるのと同じ条件）
  if v_invitee.gender = 'female' and not exists (
    select 1 from public.photos where user_id = p_invitee and review_status = 'approved'
  ) then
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

create or replace function private.qualify_referral_trigger()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.qualify_referral(new.user_id);
  return null;
end;
$$;

create trigger profiles_qualify_referral
  after update of age_verified_at on public.profiles
  for each row
  when (old.age_verified_at is null and new.age_verified_at is not null)
  execute function private.qualify_referral_trigger();

create trigger photos_qualify_referral
  after insert or update of review_status on public.photos
  for each row
  when (new.review_status = 'approved')
  execute function private.qualify_referral_trigger();

-- 退会したら、招待コードを消し、使っていない特典を取り消す（紹介の記録は相手の特典の管理のため残す）
create or replace function private.cleanup_referrals_on_delete()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.referral_codes where user_id = new.user_id;
  update public.referral_rewards
  set status = 'canceled'
  where user_id = new.user_id and status = 'pending';
  return null;
end;
$$;

create trigger profiles_cleanup_referrals
  after update of status on public.profiles
  for each row
  when (new.status = 'deleted' and old.status is distinct from 'deleted')
  execute function private.cleanup_referrals_on_delete();
