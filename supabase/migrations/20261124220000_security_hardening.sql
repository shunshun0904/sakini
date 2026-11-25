-- =============================================================================
-- 自分でできる診断で見つけたもの（設計判断 87。Notion #49）
-- =============================================================================

-- 詐欺・勧誘の注意の見つけ方（設計判断 79）を、ログインしていない人や利用者が直接呼べないようにする。
-- 呼べると、どの言葉なら引っかからないかを試せてしまう。送るときのトリガー（private.set_message_caution。
-- security definer）は持ち主の権限で呼ぶので、そのまま動く
revoke all on function public.detect_message_caution(text) from public, anon, authenticated;
grant execute on function public.detect_message_caution(text) to service_role;

-- 更新日時のトリガーの関数は、直接呼ぶものではない（トリガーは呼ぶ人の権限を見ずに動く）
revoke all on function public.set_updated_at() from public, anon, authenticated;
