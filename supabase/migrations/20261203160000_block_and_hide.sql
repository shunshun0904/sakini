-- =============================================================================
-- ブロックと非表示（オーナーの判断 2026-12-03。設計判断 181）
--
-- * さがすからブロック・通報：さがすの一覧に今出ている人も、ブロック（block_user）と通報（reports の RLS）が
--   できるようにする（これまでは、提案かマッチで関わった人だけ。ブロックは、さがすで非表示にした人と通報した人も）。
--   知り合いを一覧で見つけたときに、お互いのさがすから消せる（身バレの対策）。相手には知らせない
--   （一覧は毎晩作り直すので、消えても理由は分からない）
-- * ブロックした人の一覧と解除：本人が自分のブロックだけを見て（list_my_blocks）、解除できる（unblock_user）。
--   解除しても、終えた本マッチング・期限切れにした提案・取り消した会話は戻らない。以後、またお相手になりうるだけ
-- * さがすで非表示（discover_hides）：ブロックより軽く、自分のさがすの一覧にその人を出さないだけ。相手の一覧、
--   毎晩のAIマッチング（list_excluded_pairs には入れない）、選んだお相手は変えない。設定から戻せる
-- * 利用者は discover_hides を直接読み書きできない。security definer の関数が、本人（auth.uid()）の分だけを扱う
-- =============================================================================

-- -----------------------------------------------------------------------------
-- さがすで非表示にした人
-- -----------------------------------------------------------------------------
create table public.discover_hides (
  user_id uuid not null references public.profiles (user_id) on delete cascade,
  hidden_user_id uuid not null references public.profiles (user_id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, hidden_user_id),
  constraint discover_hides_distinct_users check (user_id <> hidden_user_id)
);
comment on table public.discover_hides is
  'さがすで非表示にした人（設計判断 181）。本人のさがすの一覧に出さないだけで、相手の一覧と毎晩のAIマッチングは変えない。'
  '利用者は直接読み書きできない（関数が本人の分だけを扱う）';

create index discover_hides_hidden_user_id_idx on public.discover_hides (hidden_user_id);

alter table public.discover_hides enable row level security;
-- Supabase は新しいテーブルを anon・authenticated に開けるので閉じる（読み書きは関数だけ）
revoke all on public.discover_hides from anon, authenticated;
grant all on public.discover_hides to service_role;

-- -----------------------------------------------------------------------------
-- さがすの一覧に今出せる人（前の版は 20261126130000_matching_limits.sql）：本人が非表示にした人を出さない
-- （相手の一覧には、これまでどおり本人が出る）
-- -----------------------------------------------------------------------------
create or replace function public.discover_visible(p_viewer uuid)
returns table (user_id uuid, list_position bigint)
language sql
stable
set search_path = ''
as $$
  select c.candidate_id, c.list_position
  from public.discover_lists dl
  join public.profiles me on me.user_id = dl.user_id
  cross join lateral unnest(dl.candidate_ids) with ordinality as c (candidate_id, list_position)
  join public.profiles p on p.user_id = c.candidate_id
  where dl.user_id = p_viewer
    and p.user_id <> p_viewer
    and p.discoverable
    and p.gender = me.seeking_gender
    and p.seeking_gender = me.gender
    and public.discover_member(p.user_id)
    and public.recently_active(p.last_active_at)
    and not exists (
      select 1 from public.blocks b
      where (b.blocker_id = p_viewer and b.blocked_id = p.user_id)
         or (b.blocker_id = p.user_id and b.blocked_id = p_viewer)
    )
    and not exists (
      select 1 from public.agent_sessions s
      where least(s.user_a, s.user_b) = least(p_viewer, p.user_id)
        and greatest(s.user_a, s.user_b) = greatest(p_viewer, p.user_id)
    )
    and not exists (
      select 1 from public.discover_hides h
      where h.user_id = p_viewer and h.hidden_user_id = p.user_id
    );
$$;
revoke all on function public.discover_visible(uuid) from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 本人のさがすの一覧に、その人が今出ているか（通報の RLS で使う。自分の一覧のことしか分からない）
-- -----------------------------------------------------------------------------
create function public.discover_shows(p_target_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.discover_visible((select auth.uid())) d where d.user_id = p_target_id
  );
$$;
revoke all on function public.discover_shows(uuid) from public, anon;
grant execute on function public.discover_shows(uuid) to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 通報できる相手（前の版は 20261123140000_matching.sql）：提案かマッチで関わった人に、さがすの一覧に今出ている人を足す。
-- 付けるマッチは、これまでどおり2人のものに限る（運営が読むメッセージの範囲を限るため）
-- -----------------------------------------------------------------------------
drop policy reports_insert_related on public.reports;
create policy reports_insert_related
  on public.reports for insert to authenticated
  with check (
    reporter_id = (select auth.uid())
    and (
      exists (
        select 1 from public.proposals p
        where p.user_id = (select auth.uid()) and p.counterpart_id = reports.reported_id
      )
      or exists (
        select 1 from public.matches m
        where (m.user_a = (select auth.uid()) and m.user_b = reports.reported_id)
           or (m.user_b = (select auth.uid()) and m.user_a = reports.reported_id)
      )
      or public.discover_shows(reports.reported_id)
    )
    and (
      reports.match_id is null
      or exists (
        select 1 from public.matches m
        where m.id = reports.match_id
          and ((m.user_a = (select auth.uid()) and m.user_b = reports.reported_id)
            or (m.user_b = (select auth.uid()) and m.user_a = reports.reported_id))
      )
    )
  );
comment on policy reports_insert_related on public.reports is
  '提案かマッチで関わった相手と、さがすの一覧に今出ている人を、本人名義で通報（設計判断 181）。付けるマッチは2人のものに限る';

-- -----------------------------------------------------------------------------
-- ブロック（前の版は 20261123140000_matching.sql）：提案かマッチで関わった相手に、さがすの一覧に今出ている人と、
-- さがすで非表示にした人（非表示にすると一覧には出ないため。知り合いと気づいてブロックに替えられるように）と、
-- 通報した人（18歳未満の疑いなどの通報で一覧から外れても、通報と一緒にブロックできるように）を足す。
-- 成立中のマッチを終了し、未回答の提案を期限切れにし、まだ実行していない会話を取り消す（これまでどおり）。
-- 非表示にしていた人なら、非表示の記録は消す（ブロックの一覧だけに出す）
-- -----------------------------------------------------------------------------
create or replace function public.block_user(p_blocked_id uuid)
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
  if p_blocked_id is null or p_blocked_id = v_me then
    raise exception 'invalid counterpart' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.proposals p where p.user_id = v_me and p.counterpart_id = p_blocked_id
  ) and not exists (
    select 1 from public.matches m
    where (m.user_a = v_me and m.user_b = p_blocked_id) or (m.user_b = v_me and m.user_a = p_blocked_id)
  ) and not exists (
    select 1 from public.discover_visible(v_me) d where d.user_id = p_blocked_id
  ) and not exists (
    select 1 from public.discover_hides h where h.user_id = v_me and h.hidden_user_id = p_blocked_id
  ) and not exists (
    select 1 from public.reports r where r.reporter_id = v_me and r.reported_id = p_blocked_id
  ) then
    raise exception 'counterpart not found' using errcode = 'P0002';
  end if;

  insert into public.blocks (blocker_id, blocked_id) values (v_me, p_blocked_id)
  on conflict do nothing;

  update public.matches
  set status = 'closed', closed_at = now()
  where status = 'active'
    and ((user_a = v_me and user_b = p_blocked_id) or (user_b = v_me and user_a = p_blocked_id));

  -- 相手にブロックが分からないよう、どちらの提案も「期限切れ」にする
  update public.proposals
  set status = 'expired'
  where status = 'pending'
    and ((user_id = v_me and counterpart_id = p_blocked_id)
      or (user_id = p_blocked_id and counterpart_id = v_me));

  delete from public.agent_sessions
  where status = 'queued'
    and least(user_a, user_b) = least(v_me, p_blocked_id)
    and greatest(user_a, user_b) = greatest(v_me, p_blocked_id);

  delete from public.discover_hides where user_id = v_me and hidden_user_id = p_blocked_id;
end;
$$;

-- -----------------------------------------------------------------------------
-- 自分がブロックした人（新しい順に200人まで）。退会した人は出さない。相手からのブロックは出さない
-- -----------------------------------------------------------------------------
create function public.list_my_blocks()
returns table (user_id uuid, display_name text, blocked_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select b.blocked_id, p.display_name, b.created_at
  from public.blocks b
  join public.profiles p on p.user_id = b.blocked_id
  where b.blocker_id = (select auth.uid())
    and p.status <> 'deleted'
  order by b.created_at desc, b.blocked_id
  limit 200;
$$;
revoke all on function public.list_my_blocks() from public, anon;
grant execute on function public.list_my_blocks() to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- ブロックを解除する（自分のブロックだけ。もう解除していても、そのまま終わる）。
-- 終えた本マッチングと、期限切れにした提案は戻さない
-- -----------------------------------------------------------------------------
create function public.unblock_user(p_blocked_id uuid)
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
  delete from public.blocks where blocker_id = v_me and blocked_id = p_blocked_id;
end;
$$;
revoke all on function public.unblock_user(uuid) from public, anon;
grant execute on function public.unblock_user(uuid) to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- さがすで非表示にする（一覧に今出ている人だけ。もう非表示にしていれば、そのまま終わる）
--   42501：ログインしていない／P0002：今は一覧に出ていない人
-- -----------------------------------------------------------------------------
create function public.hide_discover_user(p_target_id uuid)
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
  if exists (
    select 1 from public.discover_hides h where h.user_id = v_me and h.hidden_user_id = p_target_id
  ) then
    return;
  end if;
  if not exists (select 1 from public.discover_visible(v_me) d where d.user_id = p_target_id) then
    raise exception 'target is not available' using errcode = 'P0002';
  end if;

  insert into public.discover_hides (user_id, hidden_user_id) values (v_me, p_target_id)
  on conflict do nothing;
end;
$$;
revoke all on function public.hide_discover_user(uuid) from public, anon;
grant execute on function public.hide_discover_user(uuid) to authenticated, service_role;

-- 非表示をやめる（自分の記録だけ。もう戻していても、そのまま終わる）
create function public.unhide_discover_user(p_target_id uuid)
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
  delete from public.discover_hides where user_id = v_me and hidden_user_id = p_target_id;
end;
$$;
revoke all on function public.unhide_discover_user(uuid) from public, anon;
grant execute on function public.unhide_discover_user(uuid) to authenticated, service_role;

-- 自分が非表示にした人（新しい順に200人まで）。退会した人は出さない。相手の状態（ブロックなど）では変えない
create function public.list_my_discover_hides()
returns table (user_id uuid, display_name text, hidden_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select h.hidden_user_id, p.display_name, h.created_at
  from public.discover_hides h
  join public.profiles p on p.user_id = h.hidden_user_id
  where h.user_id = (select auth.uid())
    and p.status <> 'deleted'
  order by h.created_at desc, h.hidden_user_id
  limit 200;
$$;
revoke all on function public.list_my_discover_hides() from public, anon;
grant execute on function public.list_my_discover_hides() to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 回数制限（lib/rate-limit.ts の USER_RATE_LIMITS と同じ名前）
-- -----------------------------------------------------------------------------
insert into private.rate_limit_rules (name, max_count, window_seconds, description) values
  ('unblock', 30, 3600, 'ブロックの解除（設計判断 181）'),
  ('discoverHide', 60, 3600, 'さがすで非表示にする・表示に戻す（設計判断 181）');

-- -----------------------------------------------------------------------------
-- 退会（前の版は 20261127100000_signup_attributions.sql）：さがすで非表示にした・された記録も消す
-- （退会は profiles を消さない（匿名にして残す）ので、外部キーの on delete cascade では消えない）
-- -----------------------------------------------------------------------------
create or replace function public.purge_user_data(p_user_id uuid)
returns table (bucket text, path text)
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform 1 from public.profiles where user_id = p_user_id for update;
  if not found then
    raise exception 'profile not found' using errcode = 'P0002';
  end if;

  return query
    select 'photos'::text, ph.storage_path from public.photos ph where ph.user_id = p_user_id
    union all
    select 'id-documents'::text, av.storage_path
    from public.age_verifications av
    where av.user_id = p_user_id and av.storage_path is not null
    union all
    select 'id-documents'::text, av.selfie_path
    from public.age_verifications av
    where av.user_id = p_user_id and av.selfie_path is not null;

  delete from public.photos where user_id = p_user_id;
  delete from public.questionnaire_answers where user_id = p_user_id;
  delete from public.agent_personas where user_id = p_user_id;
  delete from public.selfie_challenges where user_id = p_user_id;

  -- 審査待ちは取り下げにする（審査記録は残す）
  update public.age_verifications
  set status = 'rejected', reviewed_at = now(), reject_reason = '退会により取り下げ'
  where user_id = p_user_id and status = 'pending';

  update public.age_verifications
  set storage_path = null, selfie_path = null, image_deleted_at = coalesce(image_deleted_at, now())
  where user_id = p_user_id and (storage_path is not null or selfie_path is not null);

  update public.proposals
  set status = 'expired'
  where (user_id = p_user_id or counterpart_id = p_user_id) and status = 'pending';

  update public.matches
  set status = 'closed', closed_at = now()
  where p_user_id in (user_a, user_b) and status = 'active';

  update public.profiles
  set display_name = null,
      gender = null,
      seeking_gender = null,
      birth_date = null,
      prefecture = null,
      questionnaire_completed_at = null,
      email_notifications = false,
      status = 'deleted',
      deleted_at = now()
  where user_id = p_user_id;

  -- 本人が送ったご意見と一言（本文に本人のことが書かれていることがあるため。退会の理由は、もともと結び付けない）
  delete from public.feedback where user_id = p_user_id;

  -- 端末と通信元の記録（設計判断 100）
  delete from public.account_signals where user_id = p_user_id;

  -- アプリのプッシュ通知の宛先（設計判断 102）
  delete from public.push_tokens where user_id = p_user_id;

  -- Google Play の購入の記録と、Google Play に渡した ID（設計判断 106）
  delete from public.google_play_purchases where user_id = p_user_id;
  delete from public.store_accounts where user_id = p_user_id;

  -- 位置情報（設計判断 118）：場所と条件を消し、過去の提案に出していた距離の目安も消す。
  -- 退会は profiles を消さない（匿名にして残す）ので、外部キーの on delete cascade では消えない
  perform public.stop_location_sharing(p_user_id);

  -- さがす（設計判断 122・123・181）：選んだ・選ばれた記録と、一覧の候補、ログインボーナスの残り、非表示にした・された記録
  -- （同じく on delete cascade では消えない）
  delete from public.picks where picker_id = p_user_id or target_id = p_user_id;
  delete from public.discover_lists where user_id = p_user_id;
  delete from public.discover_bonuses where user_id = p_user_id;
  delete from public.discover_hides where user_id = p_user_id or hidden_user_id = p_user_id;

  -- 広告の効果測定（設計判断 129）：数は残し、利用者との結び付きだけを外す
  update public.signup_attributions set user_id = null where user_id = p_user_id;
end;
$$;

revoke all on function public.purge_user_data(uuid) from public, anon, authenticated;
grant execute on function public.purge_user_data(uuid) to service_role;
