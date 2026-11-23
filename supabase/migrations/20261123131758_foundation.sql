-- =============================================================================
-- サキニ：DBの土台
--   * public スキーマのテーブルを Data API へ自動公開しない（明示的な GRANT のみ）
--   * 列挙型と共通の関数
-- 設計書「データモデル」「非機能要件（アクセス制御）」に対応する。
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 既定の権限：新しく作るテーブル・関数・シーケンスを anon / authenticated へ自動公開しない。
-- 公開は各テーブルで必要な操作だけを GRANT し、行は RLS で絞る。
-- -----------------------------------------------------------------------------
alter default privileges for role postgres in schema public
  revoke all on tables from anon, authenticated;
alter default privileges for role postgres in schema public
  revoke all on sequences from anon, authenticated;
alter default privileges for role postgres in schema public
  revoke all on functions from anon, authenticated, public;

-- 内部用スキーマ（Data API に公開しない）
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;
grant usage on schema private to service_role;

-- -----------------------------------------------------------------------------
-- 列挙型
-- -----------------------------------------------------------------------------
-- 利用者の状態。deleted は退会済み（設計書の5状態に追加）
create type public.profile_status as enum ('onboarding', 'waitlisted', 'active', 'paused', 'banned', 'deleted');

-- 性別。選択肢は未決のため、女性・男性・その他の3つで始める
create type public.gender as enum ('female', 'male', 'other');

-- 年齢確認と写真の審査状態
create type public.review_status as enum ('pending', 'approved', 'rejected');

-- 年齢確認に使う書類。マイナンバーカードは表面のみ受け付ける
create type public.document_type as enum ('drivers_license', 'my_number_card', 'passport', 'residence_card');

-- エージェント会話の状態
create type public.session_status as enum ('queued', 'running', 'done', 'failed');

-- 会話の話者・判定の立場（a / b）
create type public.session_side as enum ('a', 'b');

-- エージェントの判定
create type public.judgment_decision as enum ('ok', 'ng');

-- 提案の状態
create type public.proposal_status as enum ('pending', 'accepted', 'declined', 'expired');

-- マッチの状態
create type public.match_status as enum ('active', 'closed');

-- 通報の対応状態
create type public.report_status as enum ('open', 'resolved', 'dismissed');

-- -----------------------------------------------------------------------------
-- 共通の関数
-- -----------------------------------------------------------------------------

-- updated_at を自動更新するトリガー関数
create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- 運営者かどうか。運営者ロールは Auth の app_metadata.role = 'operator' で表す
-- （app_metadata は service role でしか変更できない）。
create or replace function public.is_operator()
returns boolean
language sql
stable
set search_path = ''
as $$
  select coalesce((auth.jwt() -> 'app_metadata' ->> 'role') = 'operator', false);
$$;

grant execute on function public.is_operator() to authenticated, service_role;
