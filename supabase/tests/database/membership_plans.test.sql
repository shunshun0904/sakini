-- 有料会員の3・6・12か月のプラン（Notion #97。設計判断 131）：プランの期間の列、Google Play の基本プランの ID と
-- 期間の対応、購入の記録で基本プランから期間を書くこと、本人が自分のプランを読めること
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                        raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000', id::uuid, 'authenticated', 'authenticated', email, '', now(),
       '{"provider":"email","providers":["email"]}', '{}', now(), now()
from (values
  ('9c000001-0000-0000-0000-000000000001', 'plan-a@example.com'),
  ('9c000002-0000-0000-0000-000000000002', 'plan-b@example.com'),
  ('9c000003-0000-0000-0000-000000000003', 'plan-c@example.com')
) as u(id, email);

-- 購入の結果（purchases.subscriptionsv2.get の形）。基本プランの ID を入れる
create function pg_temp.purchase(p_account uuid, p_base_plan text) returns jsonb language sql as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'subscriptionState', 'SUBSCRIPTION_STATE_ACTIVE',
    'acknowledgementState', 'ACKNOWLEDGEMENT_STATE_PENDING',
    'externalAccountIdentifiers', jsonb_build_object('obfuscatedExternalAccountId', p_account::text),
    'lineItems', jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
      'productId', 'sakini_membership',
      'expiryTime', to_char((now() + interval '300 days') at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'latestSuccessfulOrderId', 'GPA.0000-0000-0000-00009',
      'autoRenewingPlan', jsonb_build_object('autoRenewEnabled', true),
      'offerDetails', case when p_base_plan is null then null
                           else jsonb_build_object('basePlanId', p_base_plan) end)))
  ))
$$;

-- -----------------------------------------------------------------------------
-- プランの期間の列
-- -----------------------------------------------------------------------------
select has_column('public', 'subscriptions', 'plan_months', '有料会員の記録に、プランの期間がある');
select throws_ok(
  $$insert into public.subscriptions (user_id, provider, status, plan_months)
    values ('9c000003-0000-0000-0000-000000000003', 'stripe', 'active', 2)$$,
  '23514', null,
  'プランの期間は 1・3・6・12 か月だけ'
);
select lives_ok(
  $$insert into public.subscriptions (user_id, provider, customer_id, subscription_id, status, plan_months)
    values ('9c000003-0000-0000-0000-000000000003', 'stripe', 'cus_plan_c', 'sub_plan_c', 'active', 6)$$,
  'Stripe の有料会員の記録に、プランの期間を書ける'
);

-- -----------------------------------------------------------------------------
-- Google Play の基本プランの ID → 期間（@sakini/shared の GOOGLE_PLAY_BASE_PLAN_IDS と同じ）
-- -----------------------------------------------------------------------------
select results_eq(
  $$select public.google_play_plan_months(id)::int
    from unnest(array['1-month', '3-months', '6-months', '12-months']) with ordinality as t(id, n)
    order by n$$,
  $$values (1), (3), (6), (12)$$,
  '基本プランの ID から、プランの期間が分かる'
);
select is(public.google_play_plan_months('yearly'), null, '知らない基本プランは null');
select is(public.google_play_plan_months(null), null, '基本プランがなければ null');

-- -----------------------------------------------------------------------------
-- 購入の記録：基本プランから期間を書く
-- -----------------------------------------------------------------------------
select is(
  (select r.outcome from public.record_google_play_purchase(
     'gp-plan-token-a',
     pg_temp.purchase(public.google_play_account_id('9c000001-0000-0000-0000-000000000001'), '12-months'),
     '9c000001-0000-0000-0000-000000000001') r),
  'recorded',
  '12か月の基本プランの購入を記録する'
);
select is(
  (select plan_months::int from public.subscriptions where user_id = '9c000001-0000-0000-0000-000000000001'),
  12,
  '有料会員の記録に、12か月のプランと書く'
);
select is(
  (select base_plan_id from public.google_play_purchases where purchase_token = 'gp-plan-token-a'),
  '12-months',
  '購入の記録に、基本プランの ID を残す'
);

-- 基本プランが分からない購入は、期間を null にする（有料会員かどうかは変わらない）
select is(
  (select r.outcome from public.record_google_play_purchase(
     'gp-plan-token-b',
     pg_temp.purchase(public.google_play_account_id('9c000002-0000-0000-0000-000000000002'), null),
     '9c000002-0000-0000-0000-000000000002') r),
  'recorded',
  '基本プランが書かれていない購入も記録する'
);
select results_eq(
  $$select status, plan_months::int from public.subscriptions
    where user_id = '9c000002-0000-0000-0000-000000000002'$$,
  $$values ('active'::text, null::int)$$,
  '基本プランが分からなくても有料会員になり、期間は null'
);

-- 同じ購入の知らせで基本プランが分かれば、記録を直す（前に分かった基本プランは消さない）
select is(
  (select r.outcome from public.record_google_play_purchase(
     'gp-plan-token-b',
     pg_temp.purchase(public.google_play_account_id('9c000002-0000-0000-0000-000000000002'), '3-months'),
     null) r),
  'recorded',
  '通知から、同じ購入を記録し直す'
);
select is(
  (select plan_months::int from public.subscriptions where user_id = '9c000002-0000-0000-0000-000000000002'),
  3,
  '基本プランが分かれば、期間を書く'
);
select lives_ok(
  $$select public.record_google_play_purchase(
     'gp-plan-token-b',
     pg_temp.purchase(public.google_play_account_id('9c000002-0000-0000-0000-000000000002'), null),
     null)$$,
  '基本プランのない知らせも受け取る'
);
select is(
  (select base_plan_id from public.google_play_purchases where purchase_token = 'gp-plan-token-b'),
  '3-months',
  '前に分かった基本プランの ID は残す'
);

-- -----------------------------------------------------------------------------
-- 本人は自分のプランを読める。関数は利用者から呼べない
-- -----------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"9c000001-0000-0000-0000-000000000001","role":"authenticated"}', true);
select results_eq(
  $$select user_id::text, plan_months::int from public.subscriptions$$,
  $$values ('9c000001-0000-0000-0000-000000000001'::text, 12)$$,
  '本人は自分のプランの期間だけを読める'
);
select throws_ok(
  $$select public.google_play_plan_months('12-months')$$,
  '42501', null,
  '利用者は基本プランの対応の関数を呼べない（サーバーだけ）'
);
reset role;

select * from finish();
rollback;
