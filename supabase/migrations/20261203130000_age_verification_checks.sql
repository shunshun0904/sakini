-- =============================================================================
-- 年齢確認の機械の確認（設計判断 174）
--   書類の名称・発行者・生年月日と、自撮りのポーズを Claude（Amazon Bedrock の東京）で読み取り、
--   自撮りの顔と書類の顔を Amazon Rekognition で照合した結果を残す。
--   β版の間は結果を残して運営の画面に出すだけで、承認・却下は運営が目視で決める（影の運用）。
--   機械の結果と運営の判断を比べて、正式公開の前に自動の承認を入れるかを決める。
--   確認はワーカーの定期のジョブ（python -m sakini_worker.age_check）が行い、利用者からは読めない。
--   読み取った値（書類の生年月日・名称・発行者）は、審査が済んだら消す（画像を消すのと同じ。設計判断 45）
-- =============================================================================

create table public.age_verification_checks (
  verification_id uuid primary key references public.age_verifications (id) on delete cascade,
  -- pass：すべて確かめられた（自動の承認を入れたら、承認してよいもの）
  -- review：確かめられないことがある（運営の目視へ）。error：確認そのものができなかった
  outcome text not null check (outcome in ('pass', 'review', 'error')),
  reasons text[] not null default '{}',
  document_birth_date date,
  document_name text check (char_length(document_name) <= 100),
  document_issuer text check (char_length(document_issuer) <= 100),
  face_similarity numeric(5, 2) check (face_similarity between 0 and 100),
  face_threshold numeric(5, 2) check (face_threshold between 0 and 100),
  detected_pose text check (char_length(detected_pose) <= 20),
  model text check (char_length(model) <= 100),
  attempts integer not null default 1 check (attempts >= 1),
  checked_at timestamptz not null default now()
);
comment on table public.age_verification_checks is '年齢確認の機械の確認の結果（設計判断 174）。β版の間は運営の目視の参考に出すだけ。ワーカーと管理画面のサーバーだけが使う';
comment on column public.age_verification_checks.reasons is '確かめられなかったこと（birth_date_mismatch・face_mismatch・pose_mismatch など。apps/worker/src/sakini_worker/age_check/decision.py）';
comment on column public.age_verification_checks.document_birth_date is '書類から読み取った生年月日。審査が済んだら消す';
comment on column public.age_verification_checks.document_name is '書類から読み取った書類の名称。審査が済んだら消す';
comment on column public.age_verification_checks.document_issuer is '書類から読み取った発行者。審査が済んだら消す';
comment on column public.age_verification_checks.face_similarity is '自撮りと書類の顔の似ている度合い（Rekognition の CompareFaces。0〜100）';
comment on column public.age_verification_checks.detected_pose is '自撮りから読み取ったポーズ（SELFIE_POSES の値。分からなければ unclear）';
comment on column public.age_verification_checks.attempts is '確認した回数（error のときだけ、間をおいてやり直す）';

alter table public.age_verification_checks enable row level security;
revoke all on public.age_verification_checks from anon, authenticated;
grant all on public.age_verification_checks to service_role;

-- -----------------------------------------------------------------------------
-- 確認する申請：審査待ちで書類の画像があり、まだ確かめていないもの（error は、間をおいて上限の回数まで）
-- -----------------------------------------------------------------------------
create or replace function public.age_checks_due(
  p_limit integer default 20,
  p_max_attempts integer default 3,
  p_retry_after interval default interval '30 minutes',
  p_now timestamptz default now()
)
returns table (
  verification_id uuid,
  user_id uuid,
  document_type public.document_type,
  storage_path text,
  selfie_path text,
  selfie_pose text,
  declared_birth_date date
)
language sql
stable
security definer
set search_path = ''
as $$
  select av.id, av.user_id, av.document_type, av.storage_path, av.selfie_path, av.selfie_pose,
         p.birth_date
  from public.age_verifications av
  join public.profiles p on p.user_id = av.user_id
  left join public.age_verification_checks c on c.verification_id = av.id
  where av.status = 'pending'
    and av.storage_path is not null
    and (
      c.verification_id is null
      or (c.outcome = 'error' and c.attempts < p_max_attempts and c.checked_at <= p_now - p_retry_after)
    )
  order by av.created_at, av.id
  limit greatest(p_limit, 0);
$$;

-- -----------------------------------------------------------------------------
-- 確認の結果を残す。審査待ちの申請だけに残し、残せたら true を返す。
-- pass・review の結果は書き換えない（error だけ、やり直した結果で書き換え、回数を数える）。
-- 審査と同時に動いても読み取った値が残らないよう、申請の行を押さえてから書く
-- -----------------------------------------------------------------------------
create or replace function public.record_age_verification_check(
  p_verification_id uuid,
  p_outcome text,
  p_reasons text[],
  p_document_birth_date date default null,
  p_document_name text default null,
  p_document_issuer text default null,
  p_face_similarity numeric default null,
  p_face_threshold numeric default null,
  p_detected_pose text default null,
  p_model text default null,
  p_now timestamptz default now()
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_saved boolean;
begin
  perform 1 from public.age_verifications av
  where av.id = p_verification_id and av.status = 'pending'
  for share;
  if not found then
    return false;
  end if;

  with saved as (
    insert into public.age_verification_checks as c (
      verification_id, outcome, reasons, document_birth_date, document_name, document_issuer,
      face_similarity, face_threshold, detected_pose, model, checked_at
    )
    values (
      p_verification_id, p_outcome, coalesce(p_reasons, '{}'), p_document_birth_date,
      p_document_name, p_document_issuer, p_face_similarity, p_face_threshold, p_detected_pose,
      p_model, p_now
    )
    on conflict (verification_id) do update
      set outcome = excluded.outcome,
          reasons = excluded.reasons,
          document_birth_date = excluded.document_birth_date,
          document_name = excluded.document_name,
          document_issuer = excluded.document_issuer,
          face_similarity = excluded.face_similarity,
          face_threshold = excluded.face_threshold,
          detected_pose = excluded.detected_pose,
          model = excluded.model,
          attempts = c.attempts + 1,
          checked_at = excluded.checked_at
      where c.outcome = 'error'
    returning 1
  )
  select exists (select 1 from saved) into v_saved;
  return v_saved;
end;
$$;

-- -----------------------------------------------------------------------------
-- 審査が済んだら、機械が読み取った値を消す（画像を消すのと同じ扱い。結果と理由は比べるために残す）
-- -----------------------------------------------------------------------------
create or replace function private.clear_age_check_readings()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.age_verification_checks
  set document_birth_date = null, document_name = null, document_issuer = null
  where verification_id = new.id;
  return null;
end;
$$;
revoke all on function private.clear_age_check_readings() from public;

create trigger age_verifications_clear_check_readings
  after update of status on public.age_verifications
  for each row
  when (old.status = 'pending' and new.status <> 'pending')
  execute function private.clear_age_check_readings();

-- -----------------------------------------------------------------------------
-- 機械の結果と運営の判断の突き合わせ（管理画面の年齢確認の審査に出す。影の運用の確かめ）
--   decision は運営の判断（approved・rejected。まだなら pending）
-- -----------------------------------------------------------------------------
create or replace function public.admin_age_check_summary(
  p_since timestamptz default now() - interval '90 days'
)
returns table (outcome text, decision text, item_count integer)
language sql
stable
security definer
set search_path = ''
as $$
  select c.outcome, av.status::text, count(*)::integer
  from public.age_verification_checks c
  join public.age_verifications av on av.id = c.verification_id
  where c.checked_at >= p_since
  group by c.outcome, av.status
  order by c.outcome, av.status::text;
$$;

revoke all on function public.age_checks_due(integer, integer, interval, timestamptz) from public, anon, authenticated;
revoke all on function public.record_age_verification_check(
  uuid, text, text[], date, text, text, numeric, numeric, text, text, timestamptz
) from public, anon, authenticated;
revoke all on function public.admin_age_check_summary(timestamptz) from public, anon, authenticated;
grant execute on function public.age_checks_due(integer, integer, interval, timestamptz) to service_role;
grant execute on function public.record_age_verification_check(
  uuid, text, text[], date, text, text, numeric, numeric, text, text, timestamptz
) to service_role;
grant execute on function public.admin_age_check_summary(timestamptz) to service_role;
