-- =============================================================================
-- AIとの会話の報告と、設定に切り替えを出すか（設計判断 190。#231-2）
--   ・AI の返事を報告できる（ai_content_reports.source = 'ai_chat'。Google Play の AI 生成コンテンツのポリシー）。
--     話した人（自分の質問と返事をすべて読める）と、AI の持ち主（返事の済んだ、見せてよい会話を読める）が報告できる。
--     内容は Web の API が、報告した人が読める会話（RLS）から写す。会話が消えても（退会など）報告は残す
--   ・運営が AIとの会話を使えるようにしているか（ai_chat_enabled）を、利用者が読める関数にする
--     （止めている間は、設定に「お相手があなたのAIと話せる」の切り替えを出さない）
-- =============================================================================

alter table public.ai_content_reports
  add column ai_chat_turn_id bigint references public.ai_chat_turns (id) on delete set null,
  add constraint ai_content_reports_ai_chat_turn check (ai_chat_turn_id is null or source = 'ai_chat');
comment on column public.ai_content_reports.ai_chat_turn_id is
  'AIとの会話の報告のとき、どの質問と返事か（会話が消えたときは空にする。報告は残す）';

create index ai_content_reports_ai_chat_turn_id_idx on public.ai_content_reports (ai_chat_turn_id);

grant insert (ai_chat_turn_id) on public.ai_content_reports to authenticated;

-- 報告の作成：AIとの会話は、その会話で話した人か、AI の持ち主が、読める返事だけ（持ち主に見せない質問と返事は、
-- ai_chat_turns の RLS で持ち主から見えないので、持ち主は報告できない）
drop policy ai_reports_insert_own on public.ai_content_reports;
create policy ai_reports_insert_own
  on public.ai_content_reports for insert to authenticated
  with check (
    reporter_id = (select auth.uid())
    and status = 'open'
    and (
      source not in ('conversation', 'profile', 'ai_chat')
      or (
        source in ('conversation', 'profile')
        and exists (
          select 1 from public.proposals p
          where p.session_id = ai_content_reports.session_id
            and p.user_id = (select auth.uid())
        )
      )
      or (
        source = 'ai_chat'
        and exists (
          select 1
          from public.ai_chat_turns t
          join public.ai_chats c on c.id = t.chat_id
          where t.id = ai_content_reports.ai_chat_turn_id
            and t.answer is not null
            and (select auth.uid()) in (c.talker_id, c.owner_id)
        )
      )
    )
  );
comment on policy ai_reports_insert_own on public.ai_content_reports is
  '本人名義で報告する。AIどうしの会話とお相手の自己紹介は、その会話で提案を受けた当事者だけ。AIとの会話は、話した人と AI の持ち主が、読める返事だけ';

-- 運営が AIとの会話を使えるようにしているか（設定の画面とアプリが、切り替えを出すかに使う）
create or replace function public.ai_chat_enabled()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.ai_chat_enabled();
$$;
comment on function public.ai_chat_enabled() is
  'AIとの会話（設計判断 190）：運営が使えるようにしているか（service_settings.ai_chat_enabled）';
revoke all on function public.ai_chat_enabled() from public, anon;
grant execute on function public.ai_chat_enabled() to authenticated, service_role;
