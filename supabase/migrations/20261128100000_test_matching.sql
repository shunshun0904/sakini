-- =============================================================================
-- 事前登録の間の挙動テスト（設計判断 141）
--   ・テスト用アカウント（review_accounts の tester）を足す。オーナーが別のメールアドレスで登録し、運営の画面で指定する
--   ・挙動テストの入り切り（service_settings の test_matching。既定はオフ）
--   ・挙動テストの対象（架空の利用者とテスト用アカウント）だけを返す、毎晩の AIマッチングの候補
--   ・架空の利用者に届いた、返事待ちの AIマッチング（毎晩の処理が、自動で返事をする）
--   ・メールアドレスから利用者を探す（運営の画面で、テスト用アカウントを指定するため）
-- 本物の利用者は、今までどおり事前登録の間は AIマッチングをしない。テストの対象とは組まない
-- （本物の利用者の候補 list_matching_candidates は、review_accounts の人をすべて外したまま）
-- =============================================================================

-- -----------------------------------------------------------------------------
-- テスト用アカウント（tester）
-- -----------------------------------------------------------------------------
alter table public.review_accounts drop constraint review_accounts_role_check;
alter table public.review_accounts
  add constraint review_accounts_role_check check (role in ('reviewer', 'counterpart', 'tester'));
comment on table public.review_accounts is
  '審査用アカウント（reviewer）、運営が作る架空のお相手（counterpart）、オーナーの挙動テスト用アカウント（tester。設計判断 141）。日次バッチと指標から外す。service role だけが扱う';

-- -----------------------------------------------------------------------------
-- 挙動テストの入り切り（運営の画面「挙動テスト」で切り替える）
-- -----------------------------------------------------------------------------
insert into public.service_settings (key, value, description) values
  ('test_matching', 'false',
   '事前登録の間の挙動テスト（設計判断 141）。オンなら、毎晩の処理が架空の利用者とテスト用アカウントのあいだだけで AIマッチングをする')
on conflict (key) do nothing;

-- -----------------------------------------------------------------------------
-- 挙動テストの対象の候補（list_matching_candidates と同じ列・同じ決まり。違いは2つ）
--   ・review_accounts の架空の利用者（counterpart）とテスト用アカウント（tester）だけ
--   ・架空の利用者はアプリを開かないので、しばらく開いていない人を外す決まりは、テスト用アカウントにだけ当てる
-- -----------------------------------------------------------------------------
create function public.list_test_matching_candidates()
returns table (
  user_id uuid,
  display_name text,
  gender public.gender,
  seeking_gender public.gender,
  birth_date date,
  prefecture text,
  plan text,
  persona_id uuid,
  persona_text text,
  hard_constraints jsonb,
  style jsonb,
  cell_lat integer,
  cell_lng integer,
  max_distance_km smallint,
  pending_proposals integer
)
language sql
stable
security definer
set search_path = ''
as $$
  with areas as (
    select jsonb_array_elements_text(value) as code
    from public.service_settings where key = 'service_area_prefectures'
  ),
  threshold as (
    select coalesce((select (value #>> '{}')::int from public.service_settings
                     where key = 'report_suspend_threshold'), 3) as n
  ),
  reported as (
    select reported_id,
           count(*) as open_reports,
           count(*) filter (where category = 'minor') as open_minor_reports
    from public.reports where status = 'open' group by reported_id
  ),
  awaiting as (
    select pr.user_id, count(*)::int as n
    from public.proposals pr
    where pr.status = 'pending' and pr.expires_at > now()
    group by pr.user_id
  )
  select p.user_id, p.display_name, p.gender, p.seeking_gender, p.birth_date, p.prefecture, p.plan,
         ap.id, ap.persona_text, ap.hard_constraints, ap.style,
         l.cell_lat, l.cell_lng, l.max_distance_km,
         coalesce(aw.n, 0)
  from public.profiles p
  join public.review_accounts ra
    on ra.user_id = p.user_id and ra.role in ('counterpart', 'tester')
  join public.agent_personas ap on ap.user_id = p.user_id and ap.is_active
  left join reported r on r.reported_id = p.user_id
  left join awaiting aw on aw.user_id = p.user_id
  left join public.user_locations l
    on l.user_id = p.user_id and l.updated_at > now() - interval '90 days'
  where p.status = 'active'
    and p.age_verified_at is not null
    and p.reverification_requested_at is null
    and p.prefecture in (select code from areas)
    and p.gender is not null
    and p.seeking_gender is not null
    and p.birth_date is not null
    and coalesce(r.open_reports, 0) < (select n from threshold)
    and coalesce(r.open_minor_reports, 0) = 0
    and (ra.role = 'counterpart' or public.recently_active(p.last_active_at));
$$;
comment on function public.list_test_matching_candidates() is
  '事前登録の間の挙動テストの、毎晩の AIマッチングの候補（架空の利用者とテスト用アカウントだけ。設計判断 141）';
revoke all on function public.list_test_matching_candidates() from public, anon, authenticated;
grant execute on function public.list_test_matching_candidates() to service_role;

-- -----------------------------------------------------------------------------
-- 架空の利用者に届いた、返事待ちの AIマッチング（毎晩の処理が respond_to_proposal で返事をする）
-- -----------------------------------------------------------------------------
create function public.list_test_agent_pending_proposals()
returns table (proposal_id uuid, user_id uuid)
language sql
stable
security definer
set search_path = ''
as $$
  select pr.id, pr.user_id
  from public.proposals pr
  join public.review_accounts ra on ra.user_id = pr.user_id and ra.role = 'counterpart'
  where pr.status = 'pending' and pr.expires_at > now();
$$;
comment on function public.list_test_agent_pending_proposals() is
  '架空の利用者に届いた、返事待ちの AIマッチング（毎晩の処理が自動で返事をする。設計判断 141）';
revoke all on function public.list_test_agent_pending_proposals() from public, anon, authenticated;
grant execute on function public.list_test_agent_pending_proposals() to service_role;

-- -----------------------------------------------------------------------------
-- メールアドレスから利用者を探す（大文字・小文字と前後の空白は区別しない。消した人は出さない）
-- -----------------------------------------------------------------------------
create function public.find_user_id_by_email(p_email text)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select u.id from auth.users u
  where lower(u.email) = lower(trim(p_email)) and u.deleted_at is null
  limit 1;
$$;
comment on function public.find_user_id_by_email(text) is
  'メールアドレスから利用者を探す（運営の画面で、テスト用アカウントを指定するため。設計判断 141）';
revoke all on function public.find_user_id_by_email(text) from public, anon, authenticated;
grant execute on function public.find_user_id_by_email(text) to service_role;

-- -----------------------------------------------------------------------------
-- 後片付け（前の版は 20261127220000_test_agents.sql）：架空の利用者を消すときに、挙動テストもオフにする
-- -----------------------------------------------------------------------------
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
  '挙動テスト用の架空の利用者を全員消し、定期実行を外し、挙動テストをオフにする（設計判断 139・141）。事前登録の告知の前に必ず呼ぶ';
revoke all on function public.cleanup_test_agents() from public, anon, authenticated, service_role;
