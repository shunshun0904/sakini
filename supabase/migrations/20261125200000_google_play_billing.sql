-- =============================================================================
-- サキニ：Google Play の課金（Notion #76・設計判断 106）
--   アプリ（Android）の有料会員は Google Play の定期購入で売る（Web は今の Stripe のまま。設計判断 62）。
--   * store_accounts：Google Play に渡す、利用者ごとのランダムな ID（購入の obfuscatedAccountId）。
--     利用者の ID やメールアドレスなど、本人を表す値は Google に渡さない
--   * google_play_purchases：購入トークンごとの状態（Google Play Developer API の purchases.subscriptionsv2.get の結果）
--   * record_google_play_purchase()：API の結果を受け取り、購入の記録と有料会員の状態（subscriptions）を書く。
--     Web（アプリからの購入の確認）とワーカー（Google Play の通知・見直し）が、同じ規則で書く。
--     Web（Stripe）で有料会員中の人の購入は承認しない（Google Play は、3日以内に承認されない購入を返金する）。
--     二重に払わせない
--   利用者からは読めない（サーバーがサービスロールで読み書きする）
-- =============================================================================

alter table public.subscriptions
  add constraint subscriptions_provider_check check (provider in ('stripe', 'google_play'));
comment on column public.subscriptions.provider is
  '決済の手段（stripe＝Web、google_play＝アプリの Google Play の定期購入）';

-- -----------------------------------------------------------------------------
-- Google Play に渡す ID
-- -----------------------------------------------------------------------------
create table public.store_accounts (
  user_id uuid primary key references public.profiles (user_id) on delete cascade,
  google_play_account_id uuid not null unique default gen_random_uuid(),
  created_at timestamptz not null default now()
);
comment on table public.store_accounts is
  'ストアの購入に付ける、利用者ごとのランダムな ID（Google Play の obfuscatedAccountId。設計判断 106）';

alter table public.store_accounts enable row level security;
revoke all on public.store_accounts from anon, authenticated;
grant all on public.store_accounts to service_role;

-- 本人の ID を返す（なければ作る）。サーバーが本人を確かめてから呼ぶ
create or replace function public.google_play_account_id(p_user_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  insert into public.store_accounts (user_id) values (p_user_id)
  on conflict (user_id) do nothing;
  select a.google_play_account_id into v_id from public.store_accounts a where a.user_id = p_user_id;
  return v_id;
end;
$$;
revoke all on function public.google_play_account_id(uuid) from public, anon, authenticated;
grant execute on function public.google_play_account_id(uuid) to service_role;

-- -----------------------------------------------------------------------------
-- 購入の記録
-- -----------------------------------------------------------------------------
create table public.google_play_purchases (
  purchase_token text primary key check (char_length(purchase_token) between 1 and 1000),
  user_id uuid not null references public.profiles (user_id) on delete cascade,
  product_id text not null check (char_length(product_id) between 1 and 200),
  -- 前の購入（再登録・プランの変更のときに Google Play が付ける）
  linked_purchase_token text,
  -- Google Play の状態（SUBSCRIPTION_STATE_ACTIVE など）
  state text not null,
  expires_at timestamptz,
  auto_renewing boolean not null default false,
  acknowledged boolean not null default false,
  test_purchase boolean not null default false,
  latest_order_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table public.google_play_purchases is
  'Google Play の定期購入の、購入トークンごとの状態（設計判断 106。参照と更新はサーバーだけ）';

create index google_play_purchases_user_idx on public.google_play_purchases (user_id);
create index google_play_purchases_linked_idx on public.google_play_purchases (linked_purchase_token);

create trigger google_play_purchases_set_updated_at
  before update on public.google_play_purchases
  for each row execute function public.set_updated_at();

alter table public.google_play_purchases enable row level security;
revoke all on public.google_play_purchases from anon, authenticated;
grant all on public.google_play_purchases to service_role;

-- -----------------------------------------------------------------------------
-- 購入の状態を書く
--   p_purchase：purchases.subscriptionsv2.get の結果（SubscriptionPurchaseV2）
--   p_user_id：アプリからの確認なら本人（購入に付けた ID が本人のものでなければ受け付けない）。
--              通知・見直しなら null（購入に付けた ID、同じ購入トークン、前の購入トークンの順に探す）
--   outcome：recorded（有料会員の状態を書いた）、stored（購入だけ記録。別の購入が今の会員）、
--            stripe_active（Web で有料会員中。承認しない）、already_subscribed（別の購入で有料会員中。承認しない）、
--            unknown_user（誰の購入か分からない）
-- -----------------------------------------------------------------------------
create or replace function public.record_google_play_purchase(
  p_purchase_token text,
  p_purchase jsonb,
  p_user_id uuid default null
)
returns table (user_id uuid, status text, should_acknowledge boolean, outcome text)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_account text := p_purchase #>> '{externalAccountIdentifiers,obfuscatedExternalAccountId}';
  v_linked text := nullif(p_purchase ->> 'linkedPurchaseToken', '');
  v_state text := coalesce(p_purchase ->> 'subscriptionState', 'SUBSCRIPTION_STATE_UNSPECIFIED');
  v_acknowledged boolean :=
    coalesce(p_purchase ->> 'acknowledgementState', '') = 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED';
  v_account_user uuid;
  v_user uuid;
  v_expires timestamptz;
  v_product text;
  v_order text;
  v_auto boolean;
  v_status text;
  v_entitled boolean;
  v_current public.subscriptions;
  v_has_current boolean;
begin
  if coalesce(p_purchase_token, '') = '' then
    raise exception 'purchase token is required' using errcode = '22023';
  end if;

  -- 購入した人
  if v_account ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    select a.user_id into v_account_user
    from public.store_accounts a where a.google_play_account_id = v_account::uuid;
  end if;
  if p_user_id is not null then
    -- ほかの人の購入トークンを使って、有料会員にならせない
    if v_account_user is distinct from p_user_id then
      raise exception 'purchase belongs to another account' using errcode = '42501';
    end if;
    v_user := p_user_id;
  else
    v_user := coalesce(
      v_account_user,
      (select g.user_id from public.google_play_purchases g where g.purchase_token = p_purchase_token),
      (select g.user_id from public.google_play_purchases g where g.purchase_token = v_linked)
    );
  end if;
  if v_user is null then
    return query select null::uuid, null::text, false, 'unknown_user'::text;
    return;
  end if;

  -- 品目（今は月額の1つ）。期限は品目の中でいちばん遅いもの
  select max((li ->> 'expiryTime')::timestamptz),
         min(li ->> 'productId'),
         max(li ->> 'latestSuccessfulOrderId'),
         coalesce(bool_or((li #>> '{autoRenewingPlan,autoRenewEnabled}')::boolean), false)
    into v_expires, v_product, v_order, v_auto
  from jsonb_array_elements(
    case when jsonb_typeof(p_purchase -> 'lineItems') = 'array' then p_purchase -> 'lineItems'
         else '[]'::jsonb end
  ) as li;
  if v_product is null then
    raise exception 'purchase has no line items' using errcode = '22023';
  end if;

  -- 状態を、Stripe と同じ値に寄せる（active・trialing・past_due がメッセージの権利。can_message）
  v_status := case v_state
    when 'SUBSCRIPTION_STATE_ACTIVE' then 'active'
    when 'SUBSCRIPTION_STATE_CANCELED' then 'active'           -- 解約の予約。期限までは使える
    when 'SUBSCRIPTION_STATE_IN_GRACE_PERIOD' then 'past_due'  -- 支払いの猶予期間。使える
    when 'SUBSCRIPTION_STATE_ON_HOLD' then 'unpaid'            -- 支払いの保留。使えない
    when 'SUBSCRIPTION_STATE_PAUSED' then 'paused'
    when 'SUBSCRIPTION_STATE_PENDING' then 'incomplete'
    when 'SUBSCRIPTION_STATE_PENDING_PURCHASE_CANCELED' then 'incomplete_expired'
    else 'canceled'                                             -- 期限切れ・知らない状態
  end;
  -- 期限を過ぎていたら、知らせが遅れても使えないようにする
  if v_status in ('active', 'past_due') and (v_expires is null or v_expires <= now()) then
    v_status := 'canceled';
  end if;
  v_entitled := v_status in ('active', 'trialing', 'past_due');

  insert into public.google_play_purchases as g (
    purchase_token, user_id, product_id, linked_purchase_token, state, expires_at,
    auto_renewing, acknowledged, test_purchase, latest_order_id
  )
  values (
    p_purchase_token, v_user, v_product, v_linked, v_state, v_expires,
    v_auto, v_acknowledged, p_purchase ? 'testPurchase', v_order
  )
  on conflict (purchase_token) do update set
    product_id = excluded.product_id,
    linked_purchase_token = excluded.linked_purchase_token,
    state = excluded.state,
    expires_at = excluded.expires_at,
    auto_renewing = excluded.auto_renewing,
    acknowledged = g.acknowledged or excluded.acknowledged,
    test_purchase = excluded.test_purchase,
    latest_order_id = coalesce(excluded.latest_order_id, g.latest_order_id);

  select * into v_current from public.subscriptions s where s.user_id = v_user for update;
  v_has_current := found;

  -- Web（Stripe）で有料会員中：二重に払わせない（承認しなければ、Google Play が返金する）
  if v_has_current and v_current.provider = 'stripe'
     and v_current.status in ('active', 'trialing', 'past_due') then
    return query select v_user, v_status, false, 'stripe_active'::text;
    return;
  end if;

  -- 別の購入トークンで、期限内の有料会員中。今の購入を引き継いだもの（再登録・プランの変更）でなければ、
  -- 今の会員の状態は変えない（前の購入の古い知らせは記録だけ。新しい二重の購入は承認しない）
  if v_has_current and v_current.provider = 'google_play'
     and v_current.subscription_id is distinct from p_purchase_token
     and v_current.status in ('active', 'trialing', 'past_due')
     and v_current.current_period_end > now()
     and v_linked is distinct from v_current.subscription_id then
    return query select v_user, v_status, false,
      (case when v_entitled and not v_acknowledged then 'already_subscribed' else 'stored' end)::text;
    return;
  end if;

  insert into public.subscriptions as s (
    user_id, provider, customer_id, subscription_id, status, current_period_end, cancel_at_period_end
  )
  values (v_user, 'google_play', null, p_purchase_token, v_status, v_expires, not v_auto)
  on conflict (user_id) do update set
    provider = 'google_play',
    customer_id = null,
    subscription_id = excluded.subscription_id,
    status = excluded.status,
    current_period_end = excluded.current_period_end,
    cancel_at_period_end = excluded.cancel_at_period_end;

  -- 承認は、使える購入で、まだ承認していないものだけ（支払い待ちは、支払いが済んでから）
  return query select v_user, v_status, (v_entitled and not v_acknowledged), 'recorded'::text;
end;
$$;
revoke all on function public.record_google_play_purchase(text, jsonb, uuid) from public, anon, authenticated;
grant execute on function public.record_google_play_purchase(text, jsonb, uuid) to service_role;

-- -----------------------------------------------------------------------------
-- 退会：ストアの ID と購入の記録も消す（購入の取り消しは、Web が先に Google Play に頼む）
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
end;
$$;

revoke all on function public.purge_user_data(uuid) from public, anon, authenticated;
grant execute on function public.purge_user_data(uuid) to service_role;
