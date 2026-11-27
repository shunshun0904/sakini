-- 3・6・12か月のプランの更新の前のお知らせ（設計判断 133）：7日以内に更新する長いプランの有料会員だけを、
-- 同じ更新日に1回だけ取り出す。解約の予約済み・月額・退会・支払いの再試行中は除く。送れなければ戻せる。利用者は呼べない
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                        raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000', id::uuid, 'authenticated', 'authenticated', email, '', now(),
       '{"provider":"email","providers":["email"]}', '{}', now(), now()
from (values
  ('9d000001-0000-0000-0000-000000000001', 'renew-a@example.com'),   -- 12か月・5日後に更新（送る）
  ('9d000002-0000-0000-0000-000000000002', 'renew-b@example.com'),   -- 3か月・Google Play・2日後（送る）
  ('9d000003-0000-0000-0000-000000000003', 'renew-c@example.com'),   -- 月額（送らない）
  ('9d000004-0000-0000-0000-000000000004', 'renew-d@example.com'),   -- 解約の予約済み（送らない）
  ('9d000005-0000-0000-0000-000000000005', 'renew-e@example.com'),   -- 20日後（まだ送らない）
  ('9d000006-0000-0000-0000-000000000006', 'renew-f@example.com'),   -- 支払いの再試行中（送らない）
  ('9d000007-0000-0000-0000-000000000007', 'renew-g@example.com')    -- 退会（送らない）
) as u(id, email);

update public.profiles set status = 'active'
where user_id::text like '9d00000%';
update public.profiles set status = 'deleted', deleted_at = now()
where user_id = '9d000007-0000-0000-0000-000000000007';

insert into public.subscriptions
  (user_id, provider, customer_id, subscription_id, status, current_period_end, cancel_at_period_end, plan_months)
values
  ('9d000001-0000-0000-0000-000000000001', 'stripe', 'cus_r_a', 'sub_r_a', 'active', now() + interval '5 days', false, 12),
  ('9d000002-0000-0000-0000-000000000002', 'google_play', null, 'gp-renew-b', 'active', now() + interval '2 days', false, 3),
  ('9d000003-0000-0000-0000-000000000003', 'stripe', 'cus_r_c', 'sub_r_c', 'active', now() + interval '3 days', false, 1),
  ('9d000004-0000-0000-0000-000000000004', 'stripe', 'cus_r_d', 'sub_r_d', 'active', now() + interval '3 days', true, 6),
  ('9d000005-0000-0000-0000-000000000005', 'stripe', 'cus_r_e', 'sub_r_e', 'active', now() + interval '20 days', false, 12),
  ('9d000006-0000-0000-0000-000000000006', 'stripe', 'cus_r_f', 'sub_r_f', 'past_due', now() + interval '3 days', false, 12),
  ('9d000007-0000-0000-0000-000000000007', 'stripe', 'cus_r_g', 'sub_r_g', 'active', now() + interval '3 days', false, 12);

-- -----------------------------------------------------------------------------
-- 取り出す相手
-- -----------------------------------------------------------------------------
select results_eq(
  $$select email, plan_months::int, provider from public.claim_renewal_reminders(7, 100) order by email$$,
  $$values ('renew-a@example.com'::text, 12, 'stripe'::text), ('renew-b@example.com'::text, 3, 'google_play'::text)$$,
  '7日以内に更新する3・6・12か月のプランの有料会員だけを取り出す（月額・解約の予約済み・先の更新・再試行中・退会は除く）'
);
select is(
  (select count(*)::int from public.claim_renewal_reminders(7, 100)),
  0,
  '同じ更新日には二度取り出さない'
);
select is(
  (select renewal_reminded_for = current_period_end from public.subscriptions
   where user_id = '9d000001-0000-0000-0000-000000000001'),
  true,
  '送った更新日を記録する'
);

-- 送れなかったら戻し、次の回にもう一度取り出す
select lives_ok(
  $$select public.release_renewal_reminder(
      '9d000001-0000-0000-0000-000000000001',
      (select current_period_end from public.subscriptions where user_id = '9d000001-0000-0000-0000-000000000001'))$$,
  '送れなかった記録を戻せる'
);
select results_eq(
  $$select email from public.claim_renewal_reminders(7, 100)$$,
  $$values ('renew-a@example.com'::text)$$,
  '戻した人は、次の回にもう一度取り出す'
);

-- 更新日が変わったら（次の期間）、その更新日についてまた知らせる
update public.subscriptions
set current_period_end = now() + interval '6 days'
where user_id = '9d000001-0000-0000-0000-000000000001';
select results_eq(
  $$select email from public.claim_renewal_reminders(7, 100)$$,
  $$values ('renew-a@example.com'::text)$$,
  '更新日が変われば、その更新日についてまた知らせる'
);

-- 1回に取り出す数の上限と、日数の範囲
update public.subscriptions set renewal_reminded_for = null where user_id::text like '9d00000%';
select is(
  (select count(*)::int from public.claim_renewal_reminders(7, 1)),
  1,
  '1回に取り出す数を限れる（残りは次の回）'
);
select throws_ok(
  $$select * from public.claim_renewal_reminders(0, 10)$$,
  '22023', null,
  '日数は1〜30日'
);

-- -----------------------------------------------------------------------------
-- 利用者は呼べない
-- -----------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"9d000001-0000-0000-0000-000000000001","role":"authenticated"}', true);
select throws_ok(
  $$select * from public.claim_renewal_reminders(7, 10)$$,
  '42501', null,
  '利用者は、お知らせの相手を取り出せない'
);
select throws_ok(
  $$select public.release_renewal_reminder('9d000001-0000-0000-0000-000000000001', now())$$,
  '42501', null,
  '利用者は、お知らせの記録を戻せない'
);
reset role;

select * from finish();
rollback;
