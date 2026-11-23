-- =============================================================================
-- サキニ：トリガーとサーバー用の関数
--   * 登録時に profiles を作る
--   * 提供エリアの公開（トップ画面・居住地画面用）
--   * 回数制限（登録・メッセージ送信・通報・問い合わせ）
--   * 年齢確認の審査、ペルソナのバージョン作成、退会時のデータ削除
-- security definer の関数は search_path を空にし、実行権限を必要なロールにだけ与える。
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 登録時に profiles を作る
-- -----------------------------------------------------------------------------
create or replace function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (user_id) values (new.id)
  on conflict (user_id) do nothing;
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function private.handle_new_user();

-- -----------------------------------------------------------------------------
-- 提供エリア（都道府県コードの配列）。未ログインのトップ画面からも読む
-- -----------------------------------------------------------------------------
create or replace function public.get_service_area_prefectures()
returns text[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (
      select array_agg(code order by code)
      from public.service_settings s,
           jsonb_array_elements_text(s.value) as code
      where s.key = 'service_area_prefectures'
    ),
    '{}'::text[]
  );
$$;

revoke all on function public.get_service_area_prefectures() from public;
grant execute on function public.get_service_area_prefectures() to anon, authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 回数制限。窓の中で p_limit 回まで true を返し、超えたら false を返す
-- -----------------------------------------------------------------------------
create table private.rate_limit_events (
  key text not null,
  created_at timestamptz not null default now()
);
create index rate_limit_events_key_created_idx on private.rate_limit_events (key, created_at desc);

create or replace function public.consume_rate_limit(p_key text, p_limit integer, p_window_seconds integer)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  if p_limit < 1 or p_window_seconds < 1 then
    raise exception 'invalid rate limit arguments' using errcode = '22023';
  end if;

  -- 同じキーの同時実行を直列にする
  perform pg_advisory_xact_lock(hashtextextended(p_key, 0));

  delete from private.rate_limit_events
  where key = p_key
    and created_at < now() - make_interval(secs => p_window_seconds);

  select count(*) into v_count from private.rate_limit_events where key = p_key;
  if v_count >= p_limit then
    return false;
  end if;

  insert into private.rate_limit_events (key) values (p_key);
  return true;
end;
$$;

revoke all on function public.consume_rate_limit(text, integer, integer) from public, anon, authenticated;
grant execute on function public.consume_rate_limit(text, integer, integer) to service_role;

-- メッセージは API を通さず挿入するため、回数制限をトリガーで掛ける（1分30通まで）
create or replace function private.enforce_message_rate_limit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.consume_rate_limit('messages:' || new.sender_id::text, 30, 60) then
    raise exception 'too many messages' using errcode = 'P0001', hint = 'rate_limited';
  end if;
  return new;
end;
$$;

create trigger messages_rate_limit
  before insert on public.messages
  for each row execute function private.enforce_message_rate_limit();

-- 写真は1人6枚まで
create or replace function private.enforce_photo_limit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select count(*) from public.photos where user_id = new.user_id) >= 6 then
    raise exception 'photo limit reached' using errcode = 'P0001', hint = 'photo_limit';
  end if;
  return new;
end;
$$;

create trigger photos_limit
  before insert on public.photos
  for each row execute function private.enforce_photo_limit();

-- -----------------------------------------------------------------------------
-- 年齢確認の審査（承認・却下）。承認時は profiles.age_verified_at を更新する。
-- 戻り値の storage_path の画像は、呼び出し側（Next.js）が Storage から削除する。
-- -----------------------------------------------------------------------------
create or replace function public.review_age_verification(
  p_verification_id uuid,
  p_reviewer_id uuid,
  p_decision public.review_status,
  p_reject_reason text default null
)
returns table (user_id uuid, storage_path text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.age_verifications;
  v_profile public.profiles;
begin
  if p_decision not in ('approved', 'rejected') then
    raise exception 'invalid decision' using errcode = '22023';
  end if;

  select * into v_row from public.age_verifications where id = p_verification_id for update;
  if not found then
    raise exception 'age verification not found' using errcode = 'P0002';
  end if;
  if v_row.status <> 'pending' then
    raise exception 'already reviewed' using errcode = '55000';
  end if;

  if p_decision = 'rejected' and coalesce(btrim(p_reject_reason), '') = '' then
    raise exception 'reject reason is required' using errcode = '22023';
  end if;

  if p_decision = 'approved' then
    select * into v_profile from public.profiles p where p.user_id = v_row.user_id for update;
    if v_profile.birth_date is null then
      raise exception 'birth date is missing' using errcode = '22023';
    end if;
    -- 18歳未満は承認できない（日本時間の今日で判定する。誕生日当日に1つ年を取る）
    if v_profile.birth_date > ((now() at time zone 'Asia/Tokyo')::date - interval '18 years')::date then
      raise exception 'user is under 18' using errcode = '22023';
    end if;
    update public.profiles p set age_verified_at = now() where p.user_id = v_row.user_id;
  end if;

  update public.age_verifications av
  set status = p_decision,
      reviewed_by = p_reviewer_id,
      reviewed_at = now(),
      reject_reason = case when p_decision = 'rejected' then btrim(p_reject_reason) end
  where av.id = p_verification_id;

  return query select v_row.user_id, v_row.storage_path;
end;
$$;

revoke all on function public.review_age_verification(uuid, uuid, public.review_status, text) from public, anon, authenticated;
grant execute on function public.review_age_verification(uuid, uuid, public.review_status, text) to service_role;

-- -----------------------------------------------------------------------------
-- ペルソナの新バージョンを作る（ワーカーが呼ぶ）。旧バージョンは無効にして残す
-- -----------------------------------------------------------------------------
create or replace function public.create_persona_version(
  p_user_id uuid,
  p_persona_text text,
  p_hard_constraints jsonb,
  p_style jsonb,
  p_generator_name text,
  p_generator_version text
)
returns public.agent_personas
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_version integer;
  v_row public.agent_personas;
begin
  -- 同じ利用者の同時生成を直列にする
  perform 1 from public.profiles where user_id = p_user_id for update;
  if not found then
    raise exception 'profile not found' using errcode = 'P0002';
  end if;

  select coalesce(max(version), 0) + 1 into v_version
  from public.agent_personas where user_id = p_user_id;

  update public.agent_personas set is_active = false
  where user_id = p_user_id and is_active;

  insert into public.agent_personas (
    user_id, version, persona_text, hard_constraints, style, is_active,
    generator_name, generator_version
  )
  values (
    p_user_id, v_version, p_persona_text,
    coalesce(p_hard_constraints, '{}'::jsonb), coalesce(p_style, '{}'::jsonb), true,
    p_generator_name, p_generator_version
  )
  returning * into v_row;

  return v_row;
end;
$$;

revoke all on function public.create_persona_version(uuid, text, jsonb, jsonb, text, text) from public, anon, authenticated;
grant execute on function public.create_persona_version(uuid, text, jsonb, jsonb, text, text) to service_role;

-- -----------------------------------------------------------------------------
-- 退会：プロフィール、質問票、ペルソナ、写真を削除する。
-- 戻り値は削除すべき Storage のオブジェクト（呼び出し側が削除する）。
-- 相手側に残る会話ログとメッセージの扱いは未決のため、ここでは残す。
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
    where av.user_id = p_user_id and av.storage_path is not null;

  delete from public.photos where user_id = p_user_id;
  delete from public.questionnaire_answers where user_id = p_user_id;
  delete from public.agent_personas where user_id = p_user_id;

  -- 審査待ちは取り下げにする（審査記録は残す）
  update public.age_verifications
  set status = 'rejected', reviewed_at = now(), reject_reason = '退会により取り下げ'
  where user_id = p_user_id and status = 'pending';

  update public.age_verifications
  set storage_path = null, image_deleted_at = coalesce(image_deleted_at, now())
  where user_id = p_user_id and storage_path is not null;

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
end;
$$;

revoke all on function public.purge_user_data(uuid) from public, anon, authenticated;
grant execute on function public.purge_user_data(uuid) to service_role;

-- -----------------------------------------------------------------------------
-- 通知用にメールアドレスを引く（サーバー専用）
-- -----------------------------------------------------------------------------
create or replace function public.get_user_emails(p_user_ids uuid[])
returns table (user_id uuid, email text)
language sql
stable
security definer
set search_path = ''
as $$
  select u.id, u.email::text
  from auth.users u
  where u.id = any (p_user_ids)
    and u.deleted_at is null
    and u.email is not null;
$$;

revoke all on function public.get_user_emails(uuid[]) from public, anon, authenticated;
grant execute on function public.get_user_emails(uuid[]) to service_role;

-- -----------------------------------------------------------------------------
-- 人間同士のメッセージを Realtime で配信する
-- -----------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.messages;
  end if;
end;
$$;
