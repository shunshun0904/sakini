-- 外部キーに索引を付ける（Supabase の Advisors の unindexed_foreign_keys。Notion SAKINI-48、設計判断 108）
-- 参照先の行を消すとき（退会・運営者の削除など）や、外部キーの列で絞るとき、表全体を読まないようにする。
-- どれも小さい表か、これから増える表なので、ふつうの索引を足す。抜けがないことは pgTAP（foreign_key_indexes）で確かめる

-- 利用者を指す列
create index if not exists messages_sender_id_idx on public.messages (sender_id);
create index if not exists proposals_counterpart_id_idx on public.proposals (counterpart_id);
create index if not exists reports_reporter_id_idx on public.reports (reporter_id);
create index if not exists ai_content_reports_reporter_id_idx on public.ai_content_reports (reporter_id);

-- やり取り・会話・通報を指す列
create index if not exists reports_match_id_idx on public.reports (match_id);
create index if not exists feedback_match_id_idx on public.feedback (match_id);
create index if not exists agent_sessions_persona_a_id_idx on public.agent_sessions (persona_a_id);
create index if not exists agent_sessions_persona_b_id_idx on public.agent_sessions (persona_b_id);
create index if not exists ai_content_reports_session_id_idx on public.ai_content_reports (session_id);
create index if not exists moderation_actions_report_id_idx on public.moderation_actions (report_id);
create index if not exists profiles_plan_idx on public.profiles (plan);

-- 運営者を指す列（審査・対応・設定・お知らせ）
create index if not exists age_verifications_reviewed_by_idx on public.age_verifications (reviewed_by);
create index if not exists photos_reviewed_by_idx on public.photos (reviewed_by);
create index if not exists message_caution_reviews_reviewed_by_idx on public.message_caution_reviews (reviewed_by);
create index if not exists reports_resolved_by_idx on public.reports (resolved_by);
create index if not exists ai_content_reports_resolved_by_idx on public.ai_content_reports (resolved_by);
create index if not exists conversation_flags_resolved_by_idx on public.conversation_flags (resolved_by);
create index if not exists hidden_messages_hidden_by_idx on public.hidden_messages (hidden_by);
create index if not exists moderation_actions_operator_id_idx on public.moderation_actions (operator_id);
create index if not exists operator_audit_log_operator_id_idx on public.operator_audit_log (operator_id);
create index if not exists service_settings_updated_by_idx on public.service_settings (updated_by);
create index if not exists site_notices_created_by_idx on public.site_notices (created_by);
create index if not exists site_notices_emailed_by_idx on public.site_notices (emailed_by);
create index if not exists site_notices_ended_by_idx on public.site_notices (ended_by);
