-- =============================================================================
-- サキニ：友だち紹介の「1か月無料」を Google Play の有料会員に渡した記録（Notion #76・設計判断 106）
--   Google Play で有料会員中の人には、ワーカーが次の請求日を30日遅らせて渡す（purchases.subscriptionsv2.defer。
--   オーナーの判断）。Stripe の記録（stripe_reference）とは分けて、遅らせた後の期限を残す
-- =============================================================================

alter table public.referral_rewards add column store_reference text;
comment on column public.referral_rewards.store_reference is
  'ストアの課金に渡した特典の記録（Google Play は google_play_defer:遅らせた後の期限。設計判断 106）';
