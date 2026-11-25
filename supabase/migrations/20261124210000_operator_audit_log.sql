-- =============================================================================
-- 運営者の操作の記録（設計判断 85。Notion #50）
-- 運営が見たもの（身分証・自撮り、通報されたメッセージ、注意のメッセージ、AIどうしの会話、AI の様子）と、
-- 変えたもの（審査、通報の対応・利用停止、非表示、本人確認のやり直し、提供エリア、段階、お知らせ、
-- メールアドレスの変更）を、誰が・いつ・何を・どれに、で残す。中身（本文・画像）は残さない。
-- 追記だけにする（service role でも書き換え・削除はできない）
-- =============================================================================

create table public.operator_audit_log (
  id uuid primary key default gen_random_uuid(),
  operator_id uuid references auth.users (id) on delete set null,
  action text not null check (char_length(action) between 1 and 60),
  target_type text check (target_type is null or char_length(target_type) between 1 and 40),
  target_id text check (target_id is null or char_length(target_id) between 1 and 100),
  target_user_id uuid references public.profiles (user_id) on delete set null,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
comment on table public.operator_audit_log is
  '運営者の操作の記録（見た・変えた。誰が・いつ・何を・どれに）。中身は残さない。追記だけ（設計判断 85）';
comment on column public.operator_audit_log.operator_id is '操作した運営者（運営のスクリプトから変えたときは null）';
comment on column public.operator_audit_log.detail is '判断の結果や件数など（本文・画像・メールアドレスは入れない）';

create index operator_audit_log_created_idx on public.operator_audit_log (created_at desc);
create index operator_audit_log_target_user_idx
  on public.operator_audit_log (target_user_id, created_at desc);

alter table public.operator_audit_log enable row level security;
revoke all on public.operator_audit_log from anon, authenticated, service_role;
grant select, insert on public.operator_audit_log to service_role;
