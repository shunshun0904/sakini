-- =============================================================================
-- サキニ：本人らしさの評価が低い人に、質問票の見直しを勧める（Notion #68・設計判断 92）
--   提案への返事のたびに集める本人らしさの評価（1〜5。設計判断 14）のうち、今のあなたのAI（有効なペルソナ）が
--   話した会話への評価を、新しいものから返す。ホーム（Web・アプリ）は、その平均が低ければ質問票の見直しを勧める
--   （何件を見るかと基準は @sakini/shared の LIKENESS_REVIEW）。
--   質問票を直した後（あなたのAIを作り直すまで）は返さない（直した人に、続けて勧めない）
-- =============================================================================

create function public.my_recent_likeness_ratings(p_limit integer default 3)
returns table (likeness_rating smallint, responded_at timestamptz)
language sql
stable
security invoker
set search_path = ''
as $$
  select p.likeness_rating, p.responded_at
  from public.proposals p
  join public.agent_sessions s on s.id = p.session_id
  join public.agent_personas ap on ap.user_id = p.user_id and ap.is_active
  join public.profiles pr on pr.user_id = p.user_id
  where p.user_id = (select auth.uid())
    and p.likeness_rating is not null
    -- 今のあなたのAIが話した会話だけ（質問票を直して作り直す前の AI への評価は見ない）
    and ap.id = case when s.user_a = p.user_id then s.persona_a_id else s.persona_b_id end
    -- 質問票を直した後で、あなたのAIをまだ作り直していないとき（persona_is_stale と同じ条件）は返さない
    and (pr.answers_updated_at is null or pr.answers_updated_at <= ap.created_at)
  order by p.responded_at desc nulls last, p.created_at desc
  limit least(greatest(coalesce(p_limit, 3), 1), 10);
$$;
comment on function public.my_recent_likeness_ratings(integer) is
  '今のあなたのAIが話した会話への本人らしさの評価（新しいものから。質問票の見直しを勧めるかに使う。設計判断 92）';

-- 本人だけが自分の評価を読む（RLS のとおり。security invoker）
revoke all on function public.my_recent_likeness_ratings(integer) from public, anon;
grant execute on function public.my_recent_likeness_ratings(integer) to authenticated;
