-- Google Play の課金（設計判断 106）：Google Play に渡す ID、購入の状態の書き方（状態の対応・本人の確かめ・
-- Web との二重払いの防止・前の購入の引き継ぎ）、利用者から読めないこと、退会で消えること
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

-- 利用者：A・C（有料会員でない）、B（Web の Stripe で有料会員中）
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                        raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000', id::uuid, 'authenticated', 'authenticated', email, '', now(),
       '{"provider":"email","providers":["email"]}', '{}', now(), now()
from (values
  ('9b000001-0000-0000-0000-000000000001', 'gp-a@example.com'),
  ('9b000002-0000-0000-0000-000000000002', 'gp-b@example.com'),
  ('9b000003-0000-0000-0000-000000000003', 'gp-c@example.com')
) as u(id, email);

insert into public.subscriptions (user_id, provider, customer_id, subscription_id, status, current_period_end)
values ('9b000002-0000-0000-0000-000000000002', 'stripe', 'cus_gp_b', 'sub_gp_b', 'active', now() + interval '20 days');

-- 購入の結果（purchases.subscriptionsv2.get の形）を作る
create function pg_temp.purchase(
  p_account uuid, p_state text, p_expires timestamptz,
  p_acknowledged boolean default false, p_linked text default null, p_auto boolean default true
) returns jsonb language sql as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'kind', 'androidpublisher#subscriptionPurchaseV2',
    'subscriptionState', p_state,
    'acknowledgementState',
      case when p_acknowledged then 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED' else 'ACKNOWLEDGEMENT_STATE_PENDING' end,
    'linkedPurchaseToken', p_linked,
    'externalAccountIdentifiers',
      case when p_account is null then null
           else jsonb_build_object('obfuscatedExternalAccountId', p_account::text) end,
    'lineItems', jsonb_build_array(jsonb_build_object(
      'productId', 'sakini_membership',
      'expiryTime', to_char(p_expires at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'latestSuccessfulOrderId', 'GPA.0000-0000-0000-00001',
      'autoRenewingPlan', jsonb_build_object('autoRenewEnabled', p_auto)))
  ))
$$;

-- -----------------------------------------------------------------------------
-- Google Play に渡す ID
-- -----------------------------------------------------------------------------
select is(
  public.google_play_account_id('9b000001-0000-0000-0000-000000000001'),
  public.google_play_account_id('9b000001-0000-0000-0000-000000000001'),
  '同じ人には、いつも同じ ID を返す'
);
select isnt(
  public.google_play_account_id('9b000001-0000-0000-0000-000000000001'),
  public.google_play_account_id('9b000003-0000-0000-0000-000000000003'),
  '人ごとに違う ID を作る'
);
select isnt(
  public.google_play_account_id('9b000001-0000-0000-0000-000000000001'),
  '9b000001-0000-0000-0000-000000000001'::uuid,
  '利用者の ID そのものは渡さない'
);

-- -----------------------------------------------------------------------------
-- アプリからの購入の確認
-- -----------------------------------------------------------------------------
select results_eq(
  $$select user_id, status, should_acknowledge, outcome from public.record_google_play_purchase(
      'token-a1',
      pg_temp.purchase(public.google_play_account_id('9b000001-0000-0000-0000-000000000001'),
                       'SUBSCRIPTION_STATE_ACTIVE', now() + interval '30 days'),
      '9b000001-0000-0000-0000-000000000001')$$,
  $$values ('9b000001-0000-0000-0000-000000000001'::uuid, 'active'::text, true, 'recorded'::text)$$,
  '本人の購入は有料会員にし、承認するよう返す'
);
select results_eq(
  $$select provider, subscription_id, status, cancel_at_period_end, customer_id
    from public.subscriptions where user_id = '9b000001-0000-0000-0000-000000000001'$$,
  $$values ('google_play'::text, 'token-a1'::text, 'active'::text, false, null::text)$$,
  '有料会員の状態に Google Play の購入を書く'
);
select results_eq(
  $$select product_id, state, acknowledged, latest_order_id, test_purchase
    from public.google_play_purchases where purchase_token = 'token-a1'$$,
  $$values ('sakini_membership'::text, 'SUBSCRIPTION_STATE_ACTIVE'::text, false,
            'GPA.0000-0000-0000-00001'::text, false)$$,
  '購入の記録を残す'
);

select throws_ok(
  $$select * from public.record_google_play_purchase(
      'token-a1',
      pg_temp.purchase(public.google_play_account_id('9b000001-0000-0000-0000-000000000001'),
                       'SUBSCRIPTION_STATE_ACTIVE', now() + interval '30 days'),
      '9b000003-0000-0000-0000-000000000003')$$,
  '42501', null,
  'ほかの人の購入トークンでは、有料会員になれない'
);
select throws_ok(
  $$select * from public.record_google_play_purchase(
      'token-c-none',
      pg_temp.purchase(null, 'SUBSCRIPTION_STATE_ACTIVE', now() + interval '30 days'),
      '9b000003-0000-0000-0000-000000000003')$$,
  '42501', null,
  'ID の付いていない購入も、アプリからは受け付けない'
);

-- -----------------------------------------------------------------------------
-- 通知・見直し（ワーカー）：状態の対応
-- -----------------------------------------------------------------------------
select results_eq(
  $$select status, should_acknowledge, outcome from public.record_google_play_purchase(
      'token-a1',
      pg_temp.purchase(null, 'SUBSCRIPTION_STATE_CANCELED', now() + interval '10 days', true, null, false))$$,
  $$values ('active'::text, false, 'recorded'::text)$$,
  '解約の予約は、期限まで使える（承認済みなら、もう承認しない。同じ購入トークンから本人を探す）'
);
select results_eq(
  $$select cancel_at_period_end, acknowledged from public.subscriptions s
    join public.google_play_purchases g on g.purchase_token = s.subscription_id
    where s.user_id = '9b000001-0000-0000-0000-000000000001'$$,
  $$values (true, true)$$,
  '解約の予約と承認を記録する'
);

select results_eq(
  $$select array_agg(status order by n) from (
      select 1 as n, (select status from public.record_google_play_purchase('token-a1',
        pg_temp.purchase(null, 'SUBSCRIPTION_STATE_IN_GRACE_PERIOD', now() + interval '3 days', true)))
      union all
      select 2, (select status from public.record_google_play_purchase('token-a1',
        pg_temp.purchase(null, 'SUBSCRIPTION_STATE_ON_HOLD', now() - interval '1 day', true)))
      union all
      select 3, (select status from public.record_google_play_purchase('token-a1',
        pg_temp.purchase(null, 'SUBSCRIPTION_STATE_PAUSED', now() - interval '1 day', true)))
      union all
      select 4, (select status from public.record_google_play_purchase('token-a1',
        pg_temp.purchase(null, 'SUBSCRIPTION_STATE_ACTIVE', now() - interval '1 minute', true)))
      union all
      select 5, (select status from public.record_google_play_purchase('token-a1',
        pg_temp.purchase(null, 'SUBSCRIPTION_STATE_EXPIRED', now() - interval '1 day', true)))
    ) as t$$,
  $$values (array['past_due', 'unpaid', 'paused', 'canceled', 'canceled']::text[])$$,
  '猶予期間は使える（past_due）。保留・一時停止・期限切れは使えない。期限を過ぎていれば、知らせが遅れても使えない'
);

select results_eq(
  $$select user_id, status, should_acknowledge, outcome from public.record_google_play_purchase(
      'token-unknown', pg_temp.purchase(null, 'SUBSCRIPTION_STATE_ACTIVE', now() + interval '30 days'))$$,
  $$values (null::uuid, null::text, false, 'unknown_user'::text)$$,
  '誰の購入か分からない知らせは、何も書かない'
);
select is(
  (select count(*)::int from public.google_play_purchases where purchase_token = 'token-unknown'),
  0,
  '誰の購入か分からない購入は記録しない'
);

-- -----------------------------------------------------------------------------
-- Web（Stripe）で有料会員中の人：二重に払わせない
-- -----------------------------------------------------------------------------
select results_eq(
  $$select status, should_acknowledge, outcome from public.record_google_play_purchase(
      'token-b1',
      pg_temp.purchase(public.google_play_account_id('9b000002-0000-0000-0000-000000000002'),
                       'SUBSCRIPTION_STATE_ACTIVE', now() + interval '30 days'),
      '9b000002-0000-0000-0000-000000000002')$$,
  $$values ('active'::text, false, 'stripe_active'::text)$$,
  'Web で有料会員中なら、承認しない（Google Play が返金する）'
);
select results_eq(
  $$select provider, subscription_id, status from public.subscriptions
    where user_id = '9b000002-0000-0000-0000-000000000002'$$,
  $$values ('stripe'::text, 'sub_gp_b'::text, 'active'::text)$$,
  'Web の有料会員の状態は変えない'
);

-- -----------------------------------------------------------------------------
-- 前の購入の引き継ぎ（再登録・プランの変更）と、二重の購入
-- -----------------------------------------------------------------------------
select results_eq(
  $$select outcome from public.record_google_play_purchase(
      'token-a2',
      pg_temp.purchase(public.google_play_account_id('9b000001-0000-0000-0000-000000000001'),
                       'SUBSCRIPTION_STATE_ACTIVE', now() + interval '30 days', true),
      '9b000001-0000-0000-0000-000000000001')$$,
  $$values ('recorded'::text)$$,
  '前の購入が期限切れなら、新しい購入で有料会員にする'
);
select results_eq(
  $$select outcome, should_acknowledge from public.record_google_play_purchase(
      'token-a3', pg_temp.purchase(null, 'SUBSCRIPTION_STATE_ACTIVE', now() + interval '60 days', false, 'token-a2'))$$,
  $$values ('recorded'::text, true)$$,
  '今の購入を引き継いだ購入（前の購入トークンから本人を探す）は、今の会員の状態を置き換える'
);
select results_eq(
  $$select outcome from public.record_google_play_purchase(
      'token-a2', pg_temp.purchase(null, 'SUBSCRIPTION_STATE_EXPIRED', now() - interval '1 minute', true))$$,
  $$values ('stored'::text)$$,
  '引き継がれた前の購入の、後から届いた知らせは記録だけ'
);
select results_eq(
  $$select subscription_id, status from public.subscriptions
    where user_id = '9b000001-0000-0000-0000-000000000001'$$,
  $$values ('token-a3'::text, 'active'::text)$$,
  '今の会員の状態は、引き継いだ購入のまま'
);
select results_eq(
  $$select status, should_acknowledge, outcome from public.record_google_play_purchase(
      'token-a4',
      pg_temp.purchase(public.google_play_account_id('9b000001-0000-0000-0000-000000000001'),
                       'SUBSCRIPTION_STATE_ACTIVE', now() + interval '30 days'),
      '9b000001-0000-0000-0000-000000000001')$$,
  $$values ('active'::text, false, 'already_subscribed'::text)$$,
  '別の購入で有料会員中に、引き継ぎでない購入が来たら承認しない'
);

-- -----------------------------------------------------------------------------
-- 利用者から：読めず、関数も呼べない
-- -----------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims to '{"sub":"9b000001-0000-0000-0000-000000000001","role":"authenticated"}';
select throws_ok($$select * from public.google_play_purchases$$, '42501', null, '利用者は購入の記録を読めない');
select throws_ok($$select * from public.store_accounts$$, '42501', null, '利用者は ID の対応を読めない');
select throws_ok(
  $$select * from public.record_google_play_purchase('token-x', '{}'::jsonb)$$,
  '42501', null, '利用者は購入の状態を書く関数を呼べない'
);
select throws_ok(
  $$select public.google_play_account_id('9b000001-0000-0000-0000-000000000001')$$,
  '42501', null, '利用者は ID を作る関数を直接呼べない（API が本人を確かめて呼ぶ）'
);
reset role;

select throws_ok(
  $$update public.subscriptions set provider = 'app_store' where user_id = '9b000002-0000-0000-0000-000000000002'$$,
  '23514', null, '決済の手段は stripe と google_play だけ'
);

-- -----------------------------------------------------------------------------
-- 退会で消える
-- -----------------------------------------------------------------------------
select lives_ok(
  $$select * from public.purge_user_data('9b000001-0000-0000-0000-000000000001')$$,
  '退会の処理'
);
select is(
  (select count(*)::int from public.google_play_purchases where user_id = '9b000001-0000-0000-0000-000000000001')
    + (select count(*)::int from public.store_accounts where user_id = '9b000001-0000-0000-0000-000000000001'),
  0,
  '退会すると、Google Play の購入の記録と ID も消える'
);

select * from finish();
rollback;
