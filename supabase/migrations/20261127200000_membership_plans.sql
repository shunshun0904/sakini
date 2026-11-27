-- 有料会員の3・6・12か月のプラン（Notion #97。オーナーの判断 2026-11-27。設計判断 131）
--   月額 2,980円に加えて、3か月 8,040円・6か月 14,280円・12か月 23,760円（税込）。どれも同じ期間で自動更新する。
--   subscriptions.plan_months：プランの期間（か月）。Stripe は Webhook が Price の間隔から書き、
--   Google Play は購入の基本プランの ID から書く（record_google_play_purchase）。分からないときは null。
--   有料会員かどうか（can_message・messaging_access）には使わない。画面の表示と、更新の前のお知らせ・
--   途中で退会したときの返金の目安に使う

-- -----------------------------------------------------------------------------
-- プランの期間
-- -----------------------------------------------------------------------------
alter table public.subscriptions
  add column plan_months smallint check (plan_months in (1, 3, 6, 12));
comment on column public.subscriptions.plan_months is
  '有料会員のプランの期間（か月。1・3・6・12）。分からないとき（知らない Price や基本プラン）は null';

-- これまでの有料会員の記録は、月額だけ
update public.subscriptions set plan_months = 1 where plan_months is null;

alter table public.google_play_purchases
  add column base_plan_id text check (base_plan_id is null or char_length(base_plan_id) between 1 and 100);
comment on column public.google_play_purchases.base_plan_id is
  '購入した基本プランの ID（purchases.subscriptionsv2 の lineItems[].offerDetails.basePlanId）';

-- -----------------------------------------------------------------------------
-- Google Play の基本プランの ID → プランの期間（@sakini/shared の GOOGLE_PLAY_BASE_PLAN_IDS と同じ対応）
-- -----------------------------------------------------------------------------
create or replace function public.google_play_plan_months(p_base_plan_id text)
returns smallint
language sql
immutable
set search_path = ''
as $$
  select (case p_base_plan_id
    when '1-month' then 1
    when '3-months' then 3
    when '6-months' then 6
    when '12-months' then 12
  end)::smallint;
$$;
comment on function public.google_play_plan_months(text) is
  'Google Play の基本プランの ID からプランの期間（か月）。知らない ID は null';
revoke all on function public.google_play_plan_months(text) from public, anon, authenticated;
grant execute on function public.google_play_plan_months(text) to service_role;

-- -----------------------------------------------------------------------------
-- 購入の状態を書く（20261125200000_google_play_billing.sql の関数に、基本プランとプランの期間を足す）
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
  v_base_plan text;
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

  -- 品目（商品は1つ。基本プランが月額・3・6・12か月）。期限は品目の中でいちばん遅いもの
  select max((li ->> 'expiryTime')::timestamptz),
         min(li ->> 'productId'),
         max(li ->> 'latestSuccessfulOrderId'),
         coalesce(bool_or((li #>> '{autoRenewingPlan,autoRenewEnabled}')::boolean), false),
         max(li #>> '{offerDetails,basePlanId}')
    into v_expires, v_product, v_order, v_auto, v_base_plan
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
    auto_renewing, acknowledged, test_purchase, latest_order_id, base_plan_id
  )
  values (
    p_purchase_token, v_user, v_product, v_linked, v_state, v_expires,
    v_auto, v_acknowledged, p_purchase ? 'testPurchase', v_order, left(v_base_plan, 100)
  )
  on conflict (purchase_token) do update set
    product_id = excluded.product_id,
    base_plan_id = coalesce(excluded.base_plan_id, g.base_plan_id),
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
    user_id, provider, customer_id, subscription_id, status, current_period_end, cancel_at_period_end,
    plan_months
  )
  values (
    v_user, 'google_play', null, p_purchase_token, v_status, v_expires, not v_auto,
    public.google_play_plan_months(v_base_plan)
  )
  on conflict (user_id) do update set
    provider = 'google_play',
    customer_id = null,
    subscription_id = excluded.subscription_id,
    status = excluded.status,
    current_period_end = excluded.current_period_end,
    cancel_at_period_end = excluded.cancel_at_period_end,
    plan_months = excluded.plan_months;

  -- 承認は、使える購入で、まだ承認していないものだけ（支払い待ちは、支払いが済んでから）
  return query select v_user, v_status, (v_entitled and not v_acknowledged), 'recorded'::text;
end;
$$;
revoke all on function public.record_google_play_purchase(text, jsonb, uuid) from public, anon, authenticated;
grant execute on function public.record_google_play_purchase(text, jsonb, uuid) to service_role;

