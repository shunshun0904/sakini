-- =============================================================================
-- AI が作った内容の報告（設計判断 74）
-- Google Play の AI 生成コンテンツのポリシー：アプリから出ずに、不快な内容を報告・フラグできること。
-- 報告できるもの：
--   conversation：AIどうしの会話（AIマッチングしたお相手のプロフィール）。会話ログから API が内容を写す
--   profile     ：お相手の自己紹介（質問票の回答から AI がまとめたもの）
--   preview     ：あなたのAIのサンプル会話（保存しないので、報告したときの内容を残す）
--   persona     ：あなたのAIの設定（AI が作った自己紹介）
-- 作成は利用者（本人名義。AIどうしの会話は提案の当事者だけ）、参照と対応は運営者（管理画面は service role で読む）。
-- 届いた報告は、不適切な内容の検出を強めるのに使う
-- =============================================================================

create type public.ai_report_source as enum ('conversation', 'profile', 'preview', 'persona');
create type public.ai_report_category as enum (
  'offensive',      -- 不快・攻撃的
  'sexual',         -- 性的
  'discriminatory', -- 差別的
  'personal_info',  -- 個人情報や連絡先
  'not_me',         -- 本人らしくない・事実と違う
  'other'
);

create table public.ai_content_reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid not null references public.profiles (user_id) on delete cascade,
  source public.ai_report_source not null,
  category public.ai_report_category not null,
  -- AIどうしの会話・お相手の自己紹介のとき（どの提案の会話か）。会話が消えたときは空にする（報告は残す）
  session_id uuid references public.agent_sessions (id) on delete set null,
  -- どの発言か（null なら会話全体）
  turn integer check (turn is null or turn >= 0),
  -- 報告したときの内容（運営が確かめるため）
  excerpt text not null check (char_length(excerpt) between 1 and 4000),
  detail text check (detail is null or char_length(detail) <= 1000),
  status public.report_status not null default 'open',
  resolved_by uuid references auth.users (id) on delete set null,
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  constraint ai_content_reports_session check (source in ('conversation', 'profile') or session_id is null)
);
comment on table public.ai_content_reports is 'AI が作った内容の報告（作成は利用者、参照と対応は運営者）';

create index ai_content_reports_status_idx on public.ai_content_reports (status, created_at desc);

alter table public.ai_content_reports enable row level security;
revoke all on public.ai_content_reports from anon, authenticated;
grant insert (reporter_id, source, category, session_id, turn, excerpt, detail)
  on public.ai_content_reports to authenticated;
grant select on public.ai_content_reports to authenticated;
grant all on public.ai_content_reports to service_role;

create policy ai_reports_insert_own
  on public.ai_content_reports for insert to authenticated
  with check (
    reporter_id = (select auth.uid())
    and status = 'open'
    and (
      source not in ('conversation', 'profile')
      or exists (
        select 1 from public.proposals p
        where p.session_id = ai_content_reports.session_id
          and p.user_id = (select auth.uid())
      )
    )
  );
comment on policy ai_reports_insert_own on public.ai_content_reports is
  '本人名義で報告する。AIどうしの会話とお相手の自己紹介は、その会話で提案を受けた当事者だけ';

create policy ai_reports_select_operator
  on public.ai_content_reports for select to authenticated
  using ((select public.is_operator()));
comment on policy ai_reports_select_operator on public.ai_content_reports is '運営者のみ参照';
