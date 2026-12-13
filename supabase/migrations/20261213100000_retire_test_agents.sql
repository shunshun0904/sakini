-- =============================================================================
-- 挙動テスト用の架空の利用者を少しずつ入れ替える（設計判断 227。オーナーの判断、2026-12-13）
--
-- 同じ2人は一度しか話さない（agent_sessions_pair_uniq。設計書の一意制約）ので、架空の利用者100人どうしで
-- 条件に合う組を組み終えると、挙動テストの毎晩の AIマッチングが止まる（本番では、条件に合う430組のうち420組を
-- 約2週間で組み終えた。2026-12-13）。一意制約は変えずに、作ってから14日たった架空の利用者を1日4人まで消し
-- （on delete cascade で、その人の会話・提案・判定・本マッチングなども消える）、今の定期実行
-- （sakini-test-agents。2時間ごとに1人、100人まで）が新しい人を作って100人に戻す。
--
-- 消さない人
--   ・会話中（queued・running・talking）の会話がある人（続きの晩の会話を途中で消さない）
--   ・架空の利用者でない人（テスト用アカウントなど）と、会話・ブロック・通報のどれかがある人
--     （テスト用アカウントで見ている AIマッチングやメッセージの画面を消さない）
-- 挙動テストがオフのときは何もしない。事前登録の告知の前の後片付け（cleanup_test_agents()）で、
-- この定期実行も外す
-- =============================================================================

create function public.retire_test_agents(p_min_age_days integer default 14, p_limit integer default 4)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_deleted integer;
begin
  if p_min_age_days is null or p_min_age_days < 1 or p_limit is null or p_limit < 1 then
    raise exception 'p_min_age_days and p_limit must be positive' using errcode = '22023';
  end if;

  -- 作る処理・後片付けと同じ鍵で、直列にする
  perform pg_advisory_xact_lock(hashtext('sakini-test-agents'));

  if coalesce((select value from public.service_settings where key = 'test_matching'), 'false'::jsonb)
     <> 'true'::jsonb then
    return 0;
  end if;

  with fictional as (
    -- 架空の利用者：SES のテスト用の宛先で、審査用アカウントの counterpart に載っている人だけ
    select u.id, u.created_at
    from auth.users u
    join public.review_accounts ra on ra.user_id = u.id and ra.role = 'counterpart'
    where u.email like 'success+sakini-test-agent-%@simulator.amazonses.com'
  ),
  targets as (
    select f.id
    from fictional f
    where f.created_at < now() - make_interval(days => p_min_age_days)
      and not exists (
        select 1 from public.agent_sessions s
        where (s.user_a = f.id or s.user_b = f.id)
          and s.status in ('queued', 'running', 'talking'))
      and not exists (
        select 1 from public.agent_sessions s
        where (s.user_a = f.id and not exists (select 1 from fictional o where o.id = s.user_b))
           or (s.user_b = f.id and not exists (select 1 from fictional o where o.id = s.user_a)))
      and not exists (
        select 1 from public.blocks b
        where (b.blocker_id = f.id and not exists (select 1 from fictional o where o.id = b.blocked_id))
           or (b.blocked_id = f.id and not exists (select 1 from fictional o where o.id = b.blocker_id)))
      and not exists (
        select 1 from public.reports r
        where (r.reporter_id = f.id and not exists (select 1 from fictional o where o.id = r.reported_id))
           or (r.reported_id = f.id and not exists (select 1 from fictional o where o.id = r.reporter_id)))
    order by f.created_at, f.id
    limit p_limit
  ),
  deleted as (
    delete from auth.users u
    using targets t
    where u.id = t.id
      and u.email like 'success+sakini-test-agent-%@simulator.amazonses.com'
    returning 1
  )
  select count(*)::integer into v_deleted from deleted;
  return v_deleted;
end;
$$;
comment on function public.retire_test_agents(integer, integer) is
  '挙動テスト用の架空の利用者のうち、作ってから p_min_age_days 日たった人を、古い順に p_limit 人まで消す（設計判断 227）。'
  '会話中の人と、架空の利用者でない人と会話・ブロック・通報がある人は消さない。挙動テストがオフなら何もしない。戻り値は消した人数';
revoke all on function public.retire_test_agents(integer, integer) from public, anon, authenticated, service_role;

-- 日本時間の11:35（UTC 2:35）に1日1回。消した分は、同じ日の偶数時の5分の定期実行（sakini-test-agents）が
-- 1人ずつ作り直す（4人なら18:05までに戻り、その晩1時の AIマッチングに間に合う）
select cron.schedule('sakini-test-agents-retire', '35 2 * * *', 'select public.retire_test_agents()');

-- 後片付けで、入れ替えの定期実行も外す（ほかは 20261128100000_test_matching.sql と同じ）
create or replace function public.cleanup_test_agents()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_deleted integer;
begin
  perform pg_advisory_xact_lock(hashtext('sakini-test-agents'));

  if exists (select 1 from cron.job where jobname = 'sakini-test-agents') then
    perform cron.unschedule('sakini-test-agents');
  end if;
  if exists (select 1 from cron.job where jobname = 'sakini-test-agents-retire') then
    perform cron.unschedule('sakini-test-agents-retire');
  end if;

  update public.service_settings
  set value = 'false'::jsonb, updated_at = now()
  where key = 'test_matching';

  with deleted as (
    delete from auth.users
    where email like 'success+sakini-test-agent-%@simulator.amazonses.com'
    returning 1
  )
  select count(*)::integer into v_deleted from deleted;
  return v_deleted;
end;
$$;
comment on function public.cleanup_test_agents() is
  '挙動テスト用の架空の利用者を全員消し、作成と入れ替えの定期実行を外し、挙動テストをオフにする（設計判断 139・141・227）。事前登録の告知の前に必ず呼ぶ';
revoke all on function public.cleanup_test_agents() from public, anon, authenticated, service_role;
