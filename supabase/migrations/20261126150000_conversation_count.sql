-- =============================================================================
-- ホームの「AIが話したお相手」の数（設計書の画面一覧。Notion #69。設計判断 126）
--
-- 会話（agent_sessions）は、AIマッチングになったあとでないと本人も読めない（agent_sessions_select_after_proposal）。
-- そのため、数だけを返す関数を用意する（お相手も中身も返さない）。数えるのは話し終えた会話（status = 'done'）だけ。
-- 同じ2人は一度しか話さない（agent_sessions_pair_uniq）ので、会話の数がそのまま話したお相手の人数になる。
-- さがすで選ばれて話した会話は、選ばれた側には AIマッチングになるまで知らせない（設計判断 122）ので、
-- 自分あての提案（AIマッチング）ができたものだけを数える（選んだ側は、自分で選んだので数える）
-- =============================================================================

create function public.my_conversation_count()
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select count(*)::int
  from public.agent_sessions s
  where s.status = 'done'
    and (select auth.uid()) in (s.user_a, s.user_b)
    and not exists (
      select 1 from public.picks pk
      where pk.session_id = s.id
        and pk.target_id = (select auth.uid())
        and not exists (
          select 1 from public.proposals pr
          where pr.session_id = s.id and pr.user_id = (select auth.uid())
        )
    );
$$;
comment on function public.my_conversation_count() is
  '本人の AI が話し終えたお相手の数（ホームに出す）。さがすで選ばれて話した会話は、AIマッチングになるまで数えない（設計判断 126）';
revoke all on function public.my_conversation_count() from public, anon;
grant execute on function public.my_conversation_count() to authenticated;
