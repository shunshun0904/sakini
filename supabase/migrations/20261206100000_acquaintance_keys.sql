-- =============================================================================
-- サキニ：知り合いを避ける（設計判断 207）
-- オーナーの判断（2026-12-06）：身バレ対策は「基本は無料、便利さは有料」。全員が無料で使える「知り合いを避ける」を
-- 先に作る（見られずに選ぶ・写真はいいねの後などの便利さは、β版の後の有料のオプション「サキニプラス」に入れる）
--   ・本人が、会社・団体（勤務先・取引先など）と学校の名前を、あわせて5つまで登録できる（任意。ほかの人には見せない）
--   ・同じ名前を登録した人どうしは、毎晩のAIマッチング・さがすの一覧・さがすで選んだお相手との会話で、
--     お相手にしない（list_excluded_pairs に入れる。日次バッチが、次の夜から外す）。どちらも登録したときだけ効く
--   ・名前はそのまま残さない。Web のサーバーが表記の揺れをならし（packages/shared の acquaintance.ts）、DB にない鍵
--     （ACCOUNT_SIGNAL_SECRET）で元に戻せない符号（HMAC-SHA256）にして、private.acquaintance_keys に残す。
--     DB だけが漏れても、名前から符号を作って登録を確かめることはできない。本人にも名前は見せられないので、
--     画面には種類と登録した日だけを出す（直すときは、消して登録し直す）
--   ・同じ名前の人がいるか・何人いるかは、本人にも伝えない（名前を入れて、ほかの人の勤務先や学校を確かめる
--     手段にしない）。外れるのは次の夜からで、さがすの一覧は毎晩作り直す（ほかの理由でも人が入れ替わる）ので、
--     一覧から人が消えたことから登録を割り出しにくい。登録は1週間に10回まで（回数制限 acquaintance）
--   ・登録より前に始まった会話・提案・本マッチングは、そのまま続く（気づいたらブロックする）
--   ・退会で消す
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 登録した名前の符号（本人の関数だけが書き、読む。符号は本人にも返さない）
-- -----------------------------------------------------------------------------
create table private.acquaintance_keys (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (user_id) on delete cascade,
  kind text not null check (kind in ('workplace', 'school')),
  key_hash text not null check (key_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  constraint acquaintance_keys_user_key_unique unique (user_id, key_hash)
);
comment on table private.acquaintance_keys is
  '知り合いを避けるために本人が登録した、会社・団体と学校の名前の符号（HMAC-SHA256。元の名前には戻せない）。同じ符号の人どうしをお相手にしない（設計判断 207）';
comment on column private.acquaintance_keys.kind is
  'workplace：会社・団体（勤務先・取引先など）、school：学校。画面に出すためだけに使い、照らし合わせには使わない（勤め先の学校と、通った学校も重なるように）';
comment on column private.acquaintance_keys.key_hash is
  '表記の揺れをならした名前の符号。作り方は apps/web/src/lib/acquaintance-keys.ts（ならし方は packages/shared/src/acquaintance.ts）';
create index acquaintance_keys_key_hash_idx on private.acquaintance_keys (key_hash);

-- -----------------------------------------------------------------------------
-- 登録する（本人だけ。符号は Web のサーバーが作る。あわせて5つまで、同じ符号は1つ）
-- -----------------------------------------------------------------------------
create function public.add_acquaintance_key(p_kind text, p_key text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me uuid := (select auth.uid());
  v_id uuid;
begin
  if v_me is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if p_kind is null or p_kind not in ('workplace', 'school')
     or p_key is null or p_key !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid acquaintance key' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.profiles where user_id = v_me and status not in ('banned', 'deleted')
  ) then
    raise exception 'profile not found' using errcode = 'P0002';
  end if;

  -- 同じ人の登録を1つずつ行う（同時に送っても、5つの上限を超えないように）
  perform pg_advisory_xact_lock(hashtextextended('acquaintance_keys:' || v_me::text, 0));
  if exists (select 1 from private.acquaintance_keys where user_id = v_me and key_hash = p_key) then
    raise exception 'already registered' using errcode = '23505';
  end if;
  if (select count(*) from private.acquaintance_keys where user_id = v_me) >= 5 then
    raise exception 'acquaintance key limit reached' using errcode = '54000';
  end if;

  insert into private.acquaintance_keys (user_id, kind, key_hash)
  values (v_me, p_kind, p_key)
  returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.add_acquaintance_key(text, text) from public, anon;
grant execute on function public.add_acquaintance_key(text, text) to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 本人の登録の一覧（種類と登録した日だけ。符号は返さない）
-- -----------------------------------------------------------------------------
create function public.list_my_acquaintance_keys()
returns table (id uuid, kind text, created_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select k.id, k.kind, k.created_at
  from private.acquaintance_keys k
  where k.user_id = (select auth.uid())
  order by k.created_at, k.id;
$$;
revoke all on function public.list_my_acquaintance_keys() from public, anon;
grant execute on function public.list_my_acquaintance_keys() to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 本人の登録を消す（消したら true。本人の登録でなければ false）
-- -----------------------------------------------------------------------------
create function public.delete_acquaintance_key(p_id uuid)
returns boolean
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
  delete from private.acquaintance_keys where id = p_id and user_id = v_me;
  return found;
end;
$$;
revoke all on function public.delete_acquaintance_key(uuid) from public, anon;
grant execute on function public.delete_acquaintance_key(uuid) to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 日次バッチがペアにしない組（前の版は 20261123140000_matching.sql）：ブロックした組と、これまでに会話した組に、
-- 同じ名前を登録した組を足す。日次バッチは、この組を毎晩のAIマッチング・さがすで選んだお相手との会話・
-- さがすの一覧から外す（apps/worker の batch.py）
-- -----------------------------------------------------------------------------
create or replace function public.list_excluded_pairs()
returns table (user_x uuid, user_y uuid)
language sql
stable
security definer
set search_path = ''
as $$
  select least(blocker_id, blocked_id), greatest(blocker_id, blocked_id) from public.blocks
  union
  select least(user_a, user_b), greatest(user_a, user_b) from public.agent_sessions
  union
  select a.user_id, b.user_id
  from private.acquaintance_keys a
  join private.acquaintance_keys b on b.key_hash = a.key_hash and b.user_id > a.user_id;
$$;

-- -----------------------------------------------------------------------------
-- 退会したら消す（退会は profiles を消さず、状態を deleted にするので、外部キーの on delete cascade では消えない）
-- -----------------------------------------------------------------------------
create function private.delete_acquaintance_keys_on_withdrawal()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from private.acquaintance_keys where user_id = new.user_id;
  return null;
end;
$$;
revoke all on function private.delete_acquaintance_keys_on_withdrawal() from public;

create trigger profiles_acquaintance_keys_on_withdrawal
  after update of status on public.profiles
  for each row
  when (new.status = 'deleted' and old.status <> 'deleted')
  execute function private.delete_acquaintance_keys_on_withdrawal();

-- -----------------------------------------------------------------------------
-- 回数制限：登録は1週間に10回まで（消すのは設定の変更 settings で数える）
-- -----------------------------------------------------------------------------
insert into private.rate_limit_rules (name, max_count, window_seconds, description) values
  ('acquaintance', 10, 604800,
   '知り合いを避けるための名前の登録（1週間に10回まで。名前を次々に入れて、ほかの人の勤務先や学校を確かめる手段にしないため。設計判断 207）');
