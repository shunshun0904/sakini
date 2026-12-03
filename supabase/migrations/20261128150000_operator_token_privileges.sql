-- =============================================================================
-- 運営者のトークンで、Supabase の API から直接読み書きできないようにする（設計判断 152。
-- docs/service-role-usage.md の「減らす計画」の 3.）
--
-- 運営の画面と API は、運営者で二要素認証まで済んでいることを確かめてから、サーバーの secret キーで読み書きしている
-- （apps/web/src/lib/admin-page.ts・lib/auth.ts の requireOperator）。運営者のトークンで読み書きできる RLS のポリシーは、
-- どこからも使っていない。それなのに、トークンが盗まれると（画面の不具合でセッションを読まれるなど）、管理画面の入口の
-- 絞り込み（WAF。設計判断 150）も操作の記録（設計判断 85）も通らずに、Supabase の API へ直接、
--   ・サービスの設定（service_settings）を書き換えられた（段階を変えても、紹介の特典の数え直しを通らない）
--   ・設定、通報、ブロック、AI が作った内容の報告を読めた
-- これらのポリシーを外し、運営の読み書きは管理画面のサーバーを通るものだけにする
-- =============================================================================

-- サービスの設定：利用者には、行も列も渡さない（公開してよい値は service_phase() などの関数が返す）
drop policy service_settings_select_operator on public.service_settings;
drop policy service_settings_update_operator on public.service_settings;
revoke select, update on public.service_settings from authenticated;
comment on table public.service_settings is
  'サービス全体の設定。運営が管理画面（サーバー）からだけ参照・変更する。利用者のトークンでは読み書きできない（設計判断 152）';

-- 通報・ブロック・AI が作った内容の報告：利用者が作るだけ。参照は管理画面のサーバーだけ。
-- 利用者の権限（insert と、これまでの select）は、作るときの動きを変えないよう残す。参照のポリシーがないので、行は見えない
drop policy reports_select_operator on public.reports;
drop policy blocks_select_operator on public.blocks;
drop policy ai_reports_select_operator on public.ai_content_reports;
