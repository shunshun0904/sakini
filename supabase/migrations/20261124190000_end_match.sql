-- =============================================================================
-- 本マッチングを終える（設計判断 81）
-- オーナーの判断（2026-11-24）：やり取りのメニューに「本マッチングを終える」を置く。
-- 終えると、お互いにメッセージを送れなくなる（これまでのメッセージは残る）。
-- お相手には「この本マッチングは終了しました」とだけ出す（理由は出さない）。
-- 通報ではないので、運営には知らせない。ブロックとも違う（相手のプロフィールや一覧から消さない）。
-- 一度 AIマッチングした2人は、もともと日次バッチでペアにしない（list_excluded_pairs）
-- =============================================================================

create or replace function public.end_match(p_match_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.matches m where m.id = p_match_id and v_me in (m.user_a, m.user_b)
  ) then
    raise exception 'match not found' using errcode = 'P0002';
  end if;

  -- すでに終わっていれば何もしない（お相手が先に終えた・ブロックしたときも、同じ表示になる）
  update public.matches
  set status = 'closed', closed_at = now()
  where id = p_match_id and status = 'active';
end;
$$;
comment on function public.end_match(uuid) is
  '本マッチングの当事者が、本マッチングを終える（設計判断 81。理由は残さず、運営にも知らせない）';
revoke all on function public.end_match(uuid) from public, anon;
grant execute on function public.end_match(uuid) to authenticated;
