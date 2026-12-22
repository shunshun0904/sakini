-- 条件に合う方と全員組み終えた人に、ホームで理由を伝える（設計判断 245）。
-- 毎晩のバッチは、互いの条件に合う人（ブロック・会話済み・知り合いを除く）を discover_lists に残している。
-- 本人の行が空なら、新しく話せる方がいない。人数や、だれが外れているかは返さない（真偽だけ。
-- 条件を変えながら、ほかの人の年齢などを割り出せないように、答えは1日1回の晩の計算のまま）。
-- 計算のあとに条件の答えを直した人は、次の晩まで false にする（直したのに「いません」と出し続けない）。
create function public.my_candidates_exhausted()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.discover_lists dl
    where dl.user_id = (select auth.uid())
      and cardinality(dl.candidate_ids) = 0
      and not exists (
        select 1
        from public.questionnaire_answers qa
        where qa.user_id = dl.user_id
          and qa.question_id in (
            'seeking_gender', 'partner_age_range', 'partner_smoking', 'smoking',
            'wants_children', 'children_dealbreaker'
          )
          and qa.updated_at > dl.updated_at
      )
  );
$$;
comment on function public.my_candidates_exhausted() is
  '本人の条件に合う方と全員組み終えたか（毎晩の計算。条件を直したら次の晩まで false。設計判断 245）';
revoke all on function public.my_candidates_exhausted() from public, anon;
grant execute on function public.my_candidates_exhausted() to authenticated, service_role;
