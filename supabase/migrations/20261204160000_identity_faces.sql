-- =============================================================================
-- サキニ：年齢確認の自撮りの顔の数値で、同じ人の二重登録を見つける（設計判断 189）
-- 設計判断 188（氏名と生年月日の符号）の続き。オーナーの判断（2026-12-04）：顔の数値と、氏名と生年月日の符号の
-- 両方で照らし合わせる。見つけたら審査の画面に「同じ人の可能性」として出し、同じ人かを決めるのは運営。
--   ・ワーカー（python -m sakini_worker.age_check）が、審査待ちの申請の自撮りを、Amazon Rekognition（東京）の
--     コレクションの顔と照らし合わせ、そのあと自撮りの顔をコレクションに登録する。書類と自撮りの画像は審査が済むと
--     消すので、顔の登録は審査待ちのうちに行う。コレクションに残るのは顔の特徴の数値だけで、画像は残らない
--   ・却下した申請の顔と、ふつうに退会した人の顔は消す。利用停止の人の顔は、登録し直しを止めるため退会のあとも残す
--     （設計判断 188 と同じ。残す期間は弁護士と決める。Notion #19）
--   ・Rekognition の顔を消せるのはワーカーだけ（DB からは消せない）。DB の行を消すと、消す順番待ち
--     （private.identity_face_deletions）に入り、ワーカーが Rekognition から消してから順番待ちを消す
--   ・運営者と、審査用・架空の利用者・オーナーのテスト用（review_accounts）は、登録も照らし合わせもしない
--     （設計判断 185・188 と同じ。オーナーは自分の顔でテスト用アカウントを作ることがある）
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 申請ごとの顔（ワーカーだけが書く。サーバーの関数だけが読む）
-- -----------------------------------------------------------------------------
create table private.identity_faces (
  verification_id uuid primary key references public.age_verifications (id) on delete cascade,
  face_id text unique check (face_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
  attempts integer not null default 1 check (attempts >= 1),
  started_at timestamptz not null default now(),
  indexed_at timestamptz,
  retained_at timestamptz,
  check (face_id is null or indexed_at is not null)
);
comment on table private.identity_faces is
  '年齢確認の自撮りの顔と、Amazon Rekognition のコレクションの顔の対応。同じ人の二重登録を見つけるため（設計判断 189）';
comment on column private.identity_faces.face_id is
  'コレクションの顔の ID（Rekognition の FaceId）。照らし合わせの前と、自撮りから顔の数値を作れなかったときは null';
comment on column private.identity_faces.attempts is
  'ワーカーが照らし合わせを始めた回数（途中で失敗したら、間をおいて上限の回数までやり直す）';
comment on column private.identity_faces.started_at is
  'ワーカーが照らし合わせを始めた時刻。indexed_at が null のままなら、照らし合わせの途中か、途中で止まった';
comment on column private.identity_faces.indexed_at is
  '照らし合わせと登録が済んだ時刻（face_id が null なら、顔の数値を作れなかった）';
comment on column private.identity_faces.retained_at is
  '利用停止の人が退会した時刻。登録し直しを止めるため、退会のあとも残している（残す期間は弁護士と決める。Notion #19）';

-- 照らし合わせで見つかった、似ている顔（申請した側から見た向きで残す。相手の側からは逆向きに引く）
create table private.identity_face_matches (
  verification_id uuid not null references private.identity_faces (verification_id) on delete cascade,
  matched_face_id text not null,
  similarity numeric(5, 2) not null check (similarity between 0 and 100),
  primary key (verification_id, matched_face_id)
);
comment on table private.identity_face_matches is
  '照らし合わせで見つかった、似ている顔（Rekognition の SearchFacesByImage の結果。設計判断 189）';
comment on column private.identity_face_matches.similarity is
  '似ている度合い（0〜100）。基準（Terraform の face_match_similarity）以上のものだけを残す';
create index identity_face_matches_matched_face_id_idx on private.identity_face_matches (matched_face_id);

-- Rekognition から消す顔の順番待ち（ワーカーが消してから、この行を消す）
create table private.identity_face_deletions (
  id bigint generated always as identity primary key,
  verification_id uuid not null,
  face_id text,
  requested_at timestamptz not null default now()
);
comment on table private.identity_face_deletions is
  'Rekognition のコレクションから消す顔の順番待ち（設計判断 189）。ワーカーが消してから行を消す';
comment on column private.identity_face_deletions.face_id is
  '消す顔の ID。null なら登録の途中で止まった分で、コレクションの顔の外部の ID（申請の ID）で探して消す';

-- 顔の行を消したら（却下・退会・申請の削除）、Rekognition から消す順番待ちに入れる
create or replace function private.queue_identity_face_deletion()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.face_id is not null then
    insert into private.identity_face_deletions (verification_id, face_id)
    values (old.verification_id, old.face_id);
    delete from private.identity_face_matches m where m.matched_face_id = old.face_id;
  elsif old.indexed_at is null then
    -- 照らし合わせの途中（または途中で止まった）。顔が登録されているかもしれないので、申請の ID で探して消す
    insert into private.identity_face_deletions (verification_id, face_id)
    values (old.verification_id, null);
  end if;
  return null;
end;
$$;
revoke all on function private.queue_identity_face_deletion() from public;

create trigger identity_faces_queue_deletion
  after delete on private.identity_faces
  for each row
  execute function private.queue_identity_face_deletion();

-- 却下したら（退会による取り下げを含む）、その申請の顔を消す。同じ人として却下した申請の顔も消す
-- （先に登録していた人の顔が残るので、照らし合わせはそのまま働く）
create or replace function private.handle_identity_faces_on_rejection()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from private.identity_faces f where f.verification_id = new.id;
  return null;
end;
$$;
revoke all on function private.handle_identity_faces_on_rejection() from public;

create trigger age_verifications_identity_faces_on_rejection
  after update of status on public.age_verifications
  for each row
  when (new.status = 'rejected' and old.status <> 'rejected')
  execute function private.handle_identity_faces_on_rejection();

-- 退会したら消す。利用停止の人は、登録し直しを止めるため残す（設計判断 188 の符号と同じ扱い）
create or replace function private.handle_identity_faces_on_withdrawal()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.status = 'banned' then
    update private.identity_faces f
    set retained_at = now()
    from public.age_verifications av
    where av.id = f.verification_id and av.user_id = new.user_id and f.retained_at is null;
  else
    delete from private.identity_faces f
    using public.age_verifications av
    where av.id = f.verification_id and av.user_id = new.user_id;
  end if;
  return null;
end;
$$;
revoke all on function private.handle_identity_faces_on_withdrawal() from public;

create trigger profiles_identity_faces_on_withdrawal
  after update of status on public.profiles
  for each row
  when (new.status = 'deleted' and old.status <> 'deleted')
  execute function private.handle_identity_faces_on_withdrawal();

-- -----------------------------------------------------------------------------
-- ワーカー：照らし合わせる申請を取り出す（審査待ちで自撮りがあり、まだ照らし合わせていないもの。途中で止まった
-- ものは、間をおいて上限の回数までやり直す）。取り出した印（started_at）を付けてから返すので、2つのタスクが
-- 同じ申請を同時に照らし合わせない
-- -----------------------------------------------------------------------------
create or replace function public.claim_identity_faces(
  p_limit integer default 20,
  p_max_attempts integer default 3,
  p_retry_after interval default interval '30 minutes',
  p_now timestamptz default now()
)
returns table (verification_id uuid, selfie_path text)
language sql
security definer
set search_path = ''
as $$
  with due as (
    select av.id, av.selfie_path, av.created_at
    from public.age_verifications av
    join auth.users u on u.id = av.user_id
    left join private.identity_faces f on f.verification_id = av.id
    where av.status = 'pending'
      and av.selfie_path is not null
      and coalesce(u.raw_app_meta_data ->> 'role', '') <> 'operator'
      and not exists (select 1 from public.review_accounts ra where ra.user_id = av.user_id)
      and (
        f.verification_id is null
        or (f.indexed_at is null and f.attempts < p_max_attempts and f.started_at <= p_now - p_retry_after)
      )
    order by av.created_at, av.id
    limit greatest(p_limit, 0)
    for update of av skip locked
  ),
  claimed as (
    insert into private.identity_faces as f (verification_id, started_at)
    select d.id, p_now from due d
    on conflict on constraint identity_faces_pkey do update
      set attempts = f.attempts + 1, started_at = excluded.started_at
      where f.indexed_at is null
    returning f.verification_id
  )
  select d.id, d.selfie_path
  from due d
  join claimed c on c.verification_id = d.id
  order by d.created_at, d.id;
$$;
comment on function public.claim_identity_faces(integer, integer, interval, timestamptz) is
  '顔の照らし合わせをする年齢確認の申請を取り出す（設計判断 189。ワーカーだけ）';

-- -----------------------------------------------------------------------------
-- ワーカー：照らし合わせの結果を残す。p_face_id は登録した顔（顔の数値を作れなかったときは null）、
-- p_matches は似ている顔（[{"face_id": "...", "similarity": 98.5}, ...]）。
-- 残せたら true。却下・退会で行が消えていた、またはほかのタスクが先に残していたら false
-- （ワーカーは登録した顔をすぐ消す）
-- -----------------------------------------------------------------------------
create or replace function public.record_identity_face(
  p_verification_id uuid,
  p_face_id text,
  p_matches jsonb default '[]'::jsonb,
  p_now timestamptz default now()
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_indexed_at timestamptz;
begin
  select f.indexed_at into v_indexed_at
  from private.identity_faces f
  where f.verification_id = p_verification_id
  for update;
  if not found or v_indexed_at is not null then
    return false;
  end if;

  update private.identity_faces f
  set face_id = p_face_id, indexed_at = p_now
  where f.verification_id = p_verification_id;

  insert into private.identity_face_matches (verification_id, matched_face_id, similarity)
  select p_verification_id, m.face_id, max(m.similarity)
  from jsonb_to_recordset(coalesce(p_matches, '[]'::jsonb)) as m(face_id text, similarity numeric)
  where m.face_id is not null
    and m.face_id is distinct from p_face_id
    and exists (select 1 from private.identity_faces o where o.face_id = m.face_id)
  group by m.face_id;
  return true;
end;
$$;
comment on function public.record_identity_face(uuid, text, jsonb, timestamptz) is
  '顔の照らし合わせの結果（登録した顔と、似ている顔）を残す（設計判断 189。ワーカーだけ）';

-- -----------------------------------------------------------------------------
-- ワーカー：Rekognition から消す顔（古い順）と、消し終えた分を順番待ちから外す
-- -----------------------------------------------------------------------------
create or replace function public.identity_face_deletions_due(p_limit integer default 1000)
returns table (id bigint, verification_id uuid, face_id text)
language sql
stable
security definer
set search_path = ''
as $$
  select d.id, d.verification_id, d.face_id
  from private.identity_face_deletions d
  order by d.id
  limit greatest(p_limit, 0);
$$;
comment on function public.identity_face_deletions_due(integer) is
  'Rekognition のコレクションから消す顔の順番待ち（設計判断 189。ワーカーだけ）';

create or replace function public.finish_identity_face_deletions(p_ids bigint[])
returns integer
language sql
security definer
set search_path = ''
as $$
  with done as (
    delete from private.identity_face_deletions d where d.id = any(p_ids) returning 1
  )
  select count(*)::integer from done;
$$;
comment on function public.finish_identity_face_deletions(bigint[]) is
  'Rekognition から消し終えた顔を、順番待ちから外す（設計判断 189。ワーカーだけ）';

-- -----------------------------------------------------------------------------
-- 審査の画面：申請ごとの照らし合わせの状況と、似ている顔の別のアカウント（service role だけ）。
-- 照らし合わせを始めた申請ごとに1行以上（似ている人がいなければ matched_user_id は null）。
--   matched_status：registered（承認済みのアカウント）・unavailable（利用停止。退会のあとに残した分も）・
--   pending（審査待ちの別の申請）。同じ人は1行にまとめ、似ている度合いは一番高いものを返す
-- -----------------------------------------------------------------------------
create or replace function public.age_verification_face_checks(p_verification_ids uuid[])
returns table (
  verification_id uuid,
  indexed_at timestamptz,
  face_found boolean,
  matched_user_id uuid,
  matched_status text,
  similarity numeric
)
language sql
stable
security definer
set search_path = ''
as $$
  with mine as (
    select f.verification_id, f.face_id, f.indexed_at, av.user_id
    from private.identity_faces f
    join public.age_verifications av on av.id = f.verification_id
    where f.verification_id = any(p_verification_ids)
  ),
  pairs as (
    -- この申請の照らし合わせで見つかった顔
    select m.verification_id, o.verification_id as other_verification_id, x.similarity
    from mine m
    join private.identity_face_matches x on x.verification_id = m.verification_id
    join private.identity_faces o on o.face_id = x.matched_face_id
    union all
    -- あとから申請した人の照らし合わせで、この申請の顔が見つかった
    select m.verification_id, x.verification_id, x.similarity
    from mine m
    join private.identity_face_matches x on x.matched_face_id = m.face_id
  ),
  hits as (
    select p.verification_id,
           ov.user_id as matched_user_id,
           case when o.retained_at is not null or pr.status = 'banned' then 'unavailable'
                when ov.status = 'approved' then 'registered'
                else 'pending' end as matched_status,
           p.similarity
    from pairs p
    join mine m on m.verification_id = p.verification_id
    join private.identity_faces o on o.verification_id = p.other_verification_id
    join public.age_verifications ov on ov.id = o.verification_id
    join public.profiles pr on pr.user_id = ov.user_id
    join auth.users ou on ou.id = ov.user_id
    where ov.user_id <> m.user_id
      and (o.retained_at is not null or (pr.status <> 'deleted' and ov.status in ('approved', 'pending')))
      and coalesce(ou.raw_app_meta_data ->> 'role', '') <> 'operator'
      and not exists (select 1 from public.review_accounts ra where ra.user_id = ov.user_id)
  ),
  best as (
    select h.verification_id,
           h.matched_user_id,
           (array_agg(h.matched_status order by
              case h.matched_status when 'unavailable' then 0 when 'registered' then 1 else 2 end))[1]
             as matched_status,
           max(h.similarity) as similarity
    from hits h
    group by h.verification_id, h.matched_user_id
  )
  select m.verification_id, m.indexed_at, m.face_id is not null, b.matched_user_id, b.matched_status,
         b.similarity
  from mine m
  left join best b on b.verification_id = m.verification_id
  order by m.verification_id,
           case b.matched_status when 'unavailable' then 0 when 'registered' then 1 else 2 end,
           b.similarity desc nulls last;
$$;
comment on function public.age_verification_face_checks(uuid[]) is
  '年齢確認の審査の画面で、顔の照らし合わせの状況と、自撮りの顔が似ている別のアカウントを返す（設計判断 189。運営の画面だけ）';

revoke all on function public.claim_identity_faces(integer, integer, interval, timestamptz) from public, anon, authenticated;
revoke all on function public.record_identity_face(uuid, text, jsonb, timestamptz) from public, anon, authenticated;
revoke all on function public.identity_face_deletions_due(integer) from public, anon, authenticated;
revoke all on function public.finish_identity_face_deletions(bigint[]) from public, anon, authenticated;
revoke all on function public.age_verification_face_checks(uuid[]) from public, anon, authenticated;
grant execute on function public.claim_identity_faces(integer, integer, interval, timestamptz) to service_role;
grant execute on function public.record_identity_face(uuid, text, jsonb, timestamptz) to service_role;
grant execute on function public.identity_face_deletions_due(integer) to service_role;
grant execute on function public.finish_identity_face_deletions(bigint[]) to service_role;
grant execute on function public.age_verification_face_checks(uuid[]) to service_role;
