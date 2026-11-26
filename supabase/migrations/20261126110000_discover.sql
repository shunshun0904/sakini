-- =============================================================================
-- さがす（Notion #103。設計判断 122）：毎晩のAIマッチングに加えて、本人が選んだお相手とも、
-- その夜の日次バッチで AI が話す。
--
-- * さがすに出るか（profiles.discoverable）：既定はオン。設定でオフにできる。オフの人は一覧に出ず、
--   自分もさがすを使えない（見る人は見られる）。オフでも毎晩のAIマッチングは続く
-- * 一覧の候補（discover_lists）：毎晩のバッチが、1人ごとに、互いの条件（性別・年齢・地域・譲れない条件）に
--   合う人を相性の高い順に選んでおく。距離の条件は使わない（場所を少しずつ変えて、お相手の位置を割り出す
--   手口を防ぐ。設計判断 118）。読むときに、今の状態（利用中・年齢確認済み・ブロック・会話済みなど）で絞る
-- * 選んだお相手（picks）：1日に選べる人数は plan_limits.daily_picks（無料は1人。日本時間の0時に戻る）。
--   その夜のバッチが AI の会話を作る。選ばれた人には知らせない（AIマッチングしても、選ばれたとは伝えない）
-- * ぼかした写真（photo_previews）：一覧には、小さくぼかした写しだけを出し、元の写真は送らない。
--   はっきりした写真は、これまでどおりAIマッチングしてから（photos の RLS）
-- * 利用者は表を直接読み書きできない。security definer の関数が、本人（auth.uid()）の分だけを扱う
-- =============================================================================

-- -----------------------------------------------------------------------------
-- さがすに出るか（本人が設定の画面で変える）
-- -----------------------------------------------------------------------------
alter table public.profiles
  add column discoverable boolean not null default true;
comment on column public.profiles.discoverable is
  'さがすに出るか（設計判断 122）。オフの人は一覧に出ず、さがすも使えない。毎晩のAIマッチングは続く';
grant update (discoverable) on public.profiles to authenticated;

-- -----------------------------------------------------------------------------
-- 1日に選べる人数（無料は1人。上位のプランで増やす。Notion #99）
-- -----------------------------------------------------------------------------
alter table public.plan_limits
  add column daily_picks integer not null default 1 check (daily_picks >= 0);
comment on column public.plan_limits.daily_picks is
  'さがすで1日に選べる人数（日本時間の0時に戻る。設計判断 122）';

-- -----------------------------------------------------------------------------
-- 一覧の候補：毎晩のバッチが作り直す（1人1行。相性の高い順の利用者の ID）
-- -----------------------------------------------------------------------------
create table public.discover_lists (
  user_id uuid primary key references public.profiles (user_id) on delete cascade,
  -- 相性の高い順。読むときに今の状態で絞るので、あとで条件に合わなくなった人が入っていてもよい
  candidate_ids uuid[] not null check (cardinality(candidate_ids) <= 500),
  computed_on date not null,
  updated_at timestamptz not null default now()
);
comment on table public.discover_lists is
  'さがすの一覧の候補（毎晩のバッチが作る。設計判断 122）。利用者は直接読めない（search_discover が絞って返す）';

alter table public.discover_lists enable row level security;
-- Supabase は新しいテーブルを anon・authenticated に開けるので閉じる（読み書きは関数とバッチだけ）
revoke all on public.discover_lists from anon, authenticated;
grant all on public.discover_lists to service_role;

-- -----------------------------------------------------------------------------
-- 選んだお相手
-- -----------------------------------------------------------------------------
create type public.pick_status as enum ('queued', 'scheduled', 'skipped');
comment on type public.pick_status is
  'さがすで選んだお相手の状態：queued（その夜の会話を待つ）・scheduled（会話を作った）・skipped（作れなかった）';

create table public.picks (
  id uuid primary key default gen_random_uuid(),
  picker_id uuid not null references public.profiles (user_id) on delete cascade,
  target_id uuid not null references public.profiles (user_id) on delete cascade,
  status public.pick_status not null default 'queued',
  -- バッチが作った会話（scheduled のとき）
  session_id uuid references public.agent_sessions (id) on delete set null,
  created_at timestamptz not null default now(),
  processed_at timestamptz,
  constraint picks_distinct_users check (picker_id <> target_id)
);
comment on table public.picks is
  'さがすで選んだお相手（設計判断 122）。選んだ本人だけが list_my_picks で見られ、選ばれた人には見せない';

create index picks_picker_id_created_at_idx on public.picks (picker_id, created_at desc);
create index picks_target_id_idx on public.picks (target_id);
create index picks_session_id_idx on public.picks (session_id);
create index picks_queued_idx on public.picks (created_at) where status = 'queued';
-- 同じお相手は、会話を待っているあいだ1回だけ（作れなかったときは、あとでもう一度選べる）
create unique index picks_one_queued_idx on public.picks (picker_id, target_id)
  where status = 'queued';

alter table public.picks enable row level security;
revoke all on public.picks from anon, authenticated;
grant all on public.picks to service_role;

-- -----------------------------------------------------------------------------
-- ぼかした写真：承認した写真ごとに、小さくぼかした写し（data URL。数百バイト〜数キロバイト）
-- -----------------------------------------------------------------------------
create table public.photo_previews (
  photo_id uuid primary key references public.photos (id) on delete cascade,
  data_url text not null
    check (data_url like 'data:image/jpeg;base64,%' and char_length(data_url) <= 16384),
  created_at timestamptz not null default now()
);
comment on table public.photo_previews is
  'さがすに出す、小さくぼかした写真（設計判断 122）。写真を承認するときに Web のサーバーが作る。利用者は直接読めない';

alter table public.photo_previews enable row level security;
revoke all on public.photo_previews from anon, authenticated;
grant all on public.photo_previews to service_role;

-- 承認を外した写真（運営の非表示など）の写しは消す
create function public.delete_photo_preview()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.photo_previews where photo_id = new.id;
  return new;
end;
$$;
revoke all on function public.delete_photo_preview() from public, anon, authenticated;

create trigger photos_delete_preview
  after update of review_status on public.photos
  for each row
  when (new.review_status <> 'approved')
  execute function public.delete_photo_preview();

-- -----------------------------------------------------------------------------
-- 日本時間の今日の0時（1日に選べる人数を数える区切り）
-- -----------------------------------------------------------------------------
create function public.jst_day_start()
returns timestamptz
language sql
stable
set search_path = ''
as $$
  select date_trunc('day', now() at time zone 'Asia/Tokyo') at time zone 'Asia/Tokyo';
$$;
revoke all on function public.jst_day_start() from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- さがすに加われる人：毎晩のAIマッチングの対象（list_matching_candidates）と同じ条件
-- （利用中・年齢確認済み・本人確認のやり直し中でない・提供エリア内・有効なあなたのAIがある・
--   通報が基準に届いていない・18歳未満の疑いの通報がない・審査用のアカウントでない）。
-- 片方を変えたら、もう片方も変える（supabase/tests/database/discover.test.sql で同じかを確かめる）
-- -----------------------------------------------------------------------------
create function public.discover_member(p_user_id uuid)
returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (
    select 1
    from public.profiles p
    where p.user_id = p_user_id
      and p.status = 'active'
      and p.age_verified_at is not null
      and p.reverification_requested_at is null
      and p.gender is not null
      and p.seeking_gender is not null
      and p.birth_date is not null
      and p.prefecture in (
        select jsonb_array_elements_text(s.value)
        from public.service_settings s where s.key = 'service_area_prefectures'
      )
      and exists (
        select 1 from public.agent_personas ap where ap.user_id = p.user_id and ap.is_active
      )
      and not exists (select 1 from public.review_accounts ra where ra.user_id = p.user_id)
      and not exists (
        select 1 from public.reports r
        where r.reported_id = p.user_id and r.status = 'open' and r.category = 'minor'
      )
      and (select count(*) from public.reports r
           where r.reported_id = p.user_id and r.status = 'open')
          < coalesce((select (s.value #>> '{}')::int from public.service_settings s
                      where s.key = 'report_suspend_threshold'), 3)
  );
$$;
revoke all on function public.discover_member(uuid) from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- p_viewer の一覧に今出せる人（候補を、今の状態で絞る）：さがすに出ている・さがすに加われる・
-- 性別と希望する相手の性別が今も合う・どちらからもブロックしていない・まだ AI が話していない
-- -----------------------------------------------------------------------------
create function public.discover_visible(p_viewer uuid)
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
    and not exists (
      select 1 from public.blocks b
      where (b.blocker_id = p_viewer and b.blocked_id = p.user_id)
         or (b.blocker_id = p.user_id and b.blocked_id = p_viewer)
    )
    and not exists (
      select 1 from public.agent_sessions s
      where least(s.user_a, s.user_b) = least(p_viewer, p.user_id)
        and greatest(s.user_a, s.user_b) = greatest(p_viewer, p.user_id)
    );
$$;
revoke all on function public.discover_visible(uuid) from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 本人の状態（画面の出し分け）：さがすに加われるか・さがすに出ているか・一覧ができているか・
-- 1日に選べる人数と、今日選んだ人数
-- -----------------------------------------------------------------------------
create function public.discover_status()
returns table (
  status public.profile_status,
  eligible boolean,
  listed boolean,
  prepared boolean,
  daily_picks integer,
  picks_today integer
)
language sql
stable
security definer
set search_path = ''
as $$
  select p.status,
         public.discover_member(p.user_id),
         p.discoverable,
         exists (select 1 from public.discover_lists dl where dl.user_id = p.user_id),
         coalesce((select pl.daily_picks from public.plan_limits pl where pl.plan = p.plan), 1),
         (select count(*)::int from public.picks k
          where k.picker_id = p.user_id and k.created_at >= public.jst_day_start())
  from public.profiles p
  where p.user_id = (select auth.uid());
$$;
revoke all on function public.discover_status() from public, anon;
grant execute on function public.discover_status() to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 一覧（相性の高い順）。ニックネーム・年齢・居住地、AI がまとめた紹介文（あなたのAIの人物像）の冒頭120字、
-- あなたのAIの趣味・大切にしていること・結婚についての考え、ぼかした写真だけを返す。本人が書いた自己紹介
-- そのものは返さない（人物像は、連絡先を取り除いた回答から作り、作ったあとにも確かめている）。
-- くわしいプロフィールとはっきりした写真は、AIマッチングしてから。
-- 本人がさがすに加われないか、さがすに出ていなければ、何も返さない
-- -----------------------------------------------------------------------------
create function public.search_discover(
  p_min_age integer default null,
  p_max_age integer default null,
  p_prefecture text default null,
  p_limit integer default 20,
  p_offset integer default 0
)
returns table (
  user_id uuid,
  display_name text,
  age integer,
  prefecture text,
  intro text,
  interests text[],
  priorities text[],
  marriage_intent text,
  photo_id uuid,
  photo_preview text,
  picked boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  with me as (
    select p.user_id
    from public.profiles p
    where p.user_id = (select auth.uid())
      and p.discoverable
      and public.discover_member(p.user_id)
  ),
  visible as (
    select p.user_id, p.display_name, p.prefecture, v.list_position, ap.style, ap.persona_text,
           extract(year from age((now() at time zone 'Asia/Tokyo')::date, p.birth_date))::int as age
    from me
    cross join lateral public.discover_visible(me.user_id) v
    join public.profiles p on p.user_id = v.user_id
    join public.agent_personas ap on ap.user_id = p.user_id and ap.is_active
  )
  select v.user_id,
         v.display_name,
         v.age,
         v.prefecture,
         case when char_length(v.persona_text) > 120 then left(v.persona_text, 120) || '…'
              else v.persona_text end,
         case when jsonb_typeof(v.style -> 'interests') = 'array'
              then array(select jsonb_array_elements_text(v.style -> 'interests'))
              else '{}'::text[] end,
         case when jsonb_typeof(v.style #> '{values,life_priorities}') = 'array'
              then array(select jsonb_array_elements_text(v.style #> '{values,life_priorities}'))
              else '{}'::text[] end,
         v.style #>> '{values,marriage_intent}',
         ph.id,
         pv.data_url,
         exists (
           select 1 from public.picks k
           where k.picker_id = (select me.user_id from me)
             and k.target_id = v.user_id
             and k.status = 'queued'
         )
  from visible v
  left join lateral (
    select x.id from public.photos x
    where x.user_id = v.user_id and x.review_status = 'approved'
    order by x.sort_order, x.created_at
    limit 1
  ) ph on true
  left join public.photo_previews pv on pv.photo_id = ph.id
  where (p_min_age is null or v.age >= p_min_age)
    and (p_max_age is null or v.age <= p_max_age)
    and (p_prefecture is null or v.prefecture = p_prefecture)
  order by v.list_position
  limit least(greatest(coalesce(p_limit, 20), 1), 50)
  offset greatest(coalesce(p_offset, 0), 0);
$$;
revoke all on function public.search_discover(integer, integer, text, integer, integer)
  from public, anon;
grant execute on function public.search_discover(integer, integer, text, integer, integer)
  to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- お相手を選ぶ（一覧に出ている人だけ。1日に選べる人数まで）
--   42501：さがすを使えない／P0002：今は選べない人／23505：選んで会話を待っている／54000：今日はもう選べない
-- -----------------------------------------------------------------------------
create function public.create_pick(p_target_id uuid)
returns table (pick_id uuid, picks_left integer)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_user uuid := (select auth.uid());
  v_daily integer;
  v_used integer;
  v_id uuid;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  -- 同じ人の「選ぶ」を1回ずつ数える（同時に押しても、1日に選べる人数を超えない）
  perform pg_advisory_xact_lock(hashtextextended('picks:' || v_user::text, 0));

  select coalesce((select pl.daily_picks from public.plan_limits pl where pl.plan = p.plan), 1)
  into v_daily
  from public.profiles p
  where p.user_id = v_user and p.discoverable and public.discover_member(p.user_id);
  if not found then
    raise exception 'discover is not available' using errcode = '42501';
  end if;

  if not exists (select 1 from public.discover_visible(v_user) d where d.user_id = p_target_id) then
    raise exception 'target is not available' using errcode = 'P0002';
  end if;

  if exists (
    select 1 from public.picks k
    where k.picker_id = v_user and k.target_id = p_target_id and k.status = 'queued'
  ) then
    raise exception 'already picked' using errcode = '23505';
  end if;

  select count(*)::int into v_used
  from public.picks k
  where k.picker_id = v_user and k.created_at >= public.jst_day_start();
  if v_used >= v_daily then
    raise exception 'daily pick limit reached' using errcode = '54000';
  end if;

  insert into public.picks (picker_id, target_id) values (v_user, p_target_id)
  returning id into v_id;
  return query select v_id, greatest(v_daily - v_used - 1, 0);
end;
$$;
revoke all on function public.create_pick(uuid) from public, anon;
grant execute on function public.create_pick(uuid) to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 自分が選んだお相手（新しい順に50件）。状態は、会話の進み具合から決める：
--   queued（今夜 AI が話す）・scheduled（会話を作り、まだ話していない）・talked（話した）・skipped（話せなかった）
-- 自分がブロックした相手は出さない。どちらかがブロックしていれば、ぼかした写真も出さない
-- -----------------------------------------------------------------------------
create function public.list_my_picks()
returns table (
  pick_id uuid,
  target_id uuid,
  display_name text,
  age integer,
  prefecture text,
  photo_preview text,
  status text,
  created_at timestamptz,
  proposal_id uuid
)
language sql
stable
security definer
set search_path = ''
as $$
  select k.id,
         k.target_id,
         t.display_name,
         case when t.birth_date is null then null
              else extract(year from age((now() at time zone 'Asia/Tokyo')::date, t.birth_date))::int end,
         t.prefecture,
         case when exists (
                select 1 from public.blocks b
                where (b.blocker_id = k.picker_id and b.blocked_id = k.target_id)
                   or (b.blocker_id = k.target_id and b.blocked_id = k.picker_id))
              then null
              else (select pv.data_url
                    from public.photos ph
                    join public.photo_previews pv on pv.photo_id = ph.id
                    where ph.user_id = k.target_id and ph.review_status = 'approved'
                    order by ph.sort_order, ph.created_at
                    limit 1) end,
         case
           when k.status = 'queued' then 'queued'
           when k.status = 'skipped' or s.id is null or s.status = 'failed' then 'skipped'
           when s.status = 'done' then 'talked'
           else 'scheduled'
         end,
         k.created_at,
         (select pr.id from public.proposals pr
          where pr.session_id = k.session_id and pr.user_id = k.picker_id)
  from public.picks k
  join public.profiles t on t.user_id = k.target_id
  left join public.agent_sessions s on s.id = k.session_id
  where k.picker_id = (select auth.uid())
    and t.status <> 'deleted'
    and not exists (
      select 1 from public.blocks b where b.blocker_id = k.picker_id and b.blocked_id = k.target_id
    )
  order by k.created_at desc
  limit 50;
$$;
revoke all on function public.list_my_picks() from public, anon;
grant execute on function public.list_my_picks() to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 日次バッチ：会話を待っている選んだお相手（古い順。選ばれた人がさがすに出ているか）
-- -----------------------------------------------------------------------------
create function public.list_queued_picks()
returns table (
  id uuid,
  picker_id uuid,
  target_id uuid,
  created_at timestamptz,
  target_discoverable boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  select k.id, k.picker_id, k.target_id, k.created_at, t.discoverable
  from public.picks k
  join public.profiles t on t.user_id = k.target_id
  where k.status = 'queued';
$$;

-- 日次バッチ：選んだお相手との会話を作り、選んだ記録に結び付ける（1行に、同じ2人の選んだ記録をまとめる。
-- どちらかが選んだ相手に選ばれていたときは、1つの会話にする）。ブロックし合っている組と、
-- すでに会話のある組は作らず、skipped にする。作った会話の数を返す
create function public.schedule_picks(p_rows jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  r jsonb;
  v_ids uuid[];
  v_session uuid;
  v_count integer := 0;
begin
  for r in select value from jsonb_array_elements(p_rows) loop
    v_ids := array(select jsonb_array_elements_text(r -> 'pick_ids')::uuid);
    v_session := null;
    if not exists (
      select 1 from public.blocks b
      where (b.blocker_id = (r ->> 'user_a')::uuid and b.blocked_id = (r ->> 'user_b')::uuid)
         or (b.blocker_id = (r ->> 'user_b')::uuid and b.blocked_id = (r ->> 'user_a')::uuid)
    ) then
      insert into public.agent_sessions (
        user_a, user_b, persona_a_id, persona_b_id, engine_name, engine_version, status, run_date
      )
      values (
        (r ->> 'user_a')::uuid, (r ->> 'user_b')::uuid,
        (r ->> 'persona_a_id')::uuid, (r ->> 'persona_b_id')::uuid,
        r ->> 'engine_name', r ->> 'engine_version', 'queued', (r ->> 'run_date')::date
      )
      on conflict do nothing
      returning id into v_session;
    end if;

    if v_session is null then
      update public.picks set status = 'skipped', processed_at = now()
      where id = any (v_ids) and status = 'queued';
    else
      update public.picks set status = 'scheduled', session_id = v_session, processed_at = now()
      where id = any (v_ids) and status = 'queued';
      v_count := v_count + 1;
    end if;
  end loop;
  return v_count;
end;
$$;

-- 日次バッチ：会話を作れない選んだ記録を skipped にする（選ばれた人がお休み中・さがすに出なくなった・
-- 条件が合わなくなった・待ちすぎた など。理由は残さず、選んだ人にも伝えない）
create function public.skip_picks(p_ids uuid[])
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  update public.picks set status = 'skipped', processed_at = now()
  where id = any (p_ids) and status = 'queued';
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- 日次バッチ：済んでから30日たった選んだ記録を消す（だれを選んだかは、長く持たない）
create function public.prune_picks()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  delete from public.picks
  where status <> 'queued' and processed_at < now() - interval '30 days';
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- 日次バッチ：一覧の候補を保存する（1行に1人。候補は相性の高い順）
create function public.save_discover_lists(p_run_date date, p_rows jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  insert into public.discover_lists (user_id, candidate_ids, computed_on, updated_at)
  select (r ->> 'user_id')::uuid,
         array(select e::uuid
               from jsonb_array_elements_text(r -> 'candidate_ids') with ordinality as t (e, i)
               order by i),
         p_run_date,
         now()
  from jsonb_array_elements(p_rows) as r
  where exists (select 1 from public.profiles p where p.user_id = (r ->> 'user_id')::uuid)
  on conflict (user_id) do update
  set candidate_ids = excluded.candidate_ids,
      computed_on = excluded.computed_on,
      updated_at = excluded.updated_at;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- 日次バッチ：今夜作り直さなかった人（今夜の対象でない人）の一覧を消す
create function public.prune_discover_lists(p_run_date date)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  delete from public.discover_lists where computed_on < p_run_date;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.list_queued_picks() from public, anon, authenticated;
revoke all on function public.schedule_picks(jsonb) from public, anon, authenticated;
revoke all on function public.skip_picks(uuid[]) from public, anon, authenticated;
revoke all on function public.prune_picks() from public, anon, authenticated;
revoke all on function public.save_discover_lists(date, jsonb) from public, anon, authenticated;
revoke all on function public.prune_discover_lists(date) from public, anon, authenticated;
grant execute on function public.list_queued_picks() to service_role;
grant execute on function public.schedule_picks(jsonb) to service_role;
grant execute on function public.skip_picks(uuid[]) to service_role;
grant execute on function public.prune_picks() to service_role;
grant execute on function public.save_discover_lists(date, jsonb) to service_role;
grant execute on function public.prune_discover_lists(date) to service_role;

-- -----------------------------------------------------------------------------
-- 退会（前の版は 20261126100000_location.sql）：選んだ・選ばれた記録と、一覧の候補も消す
-- （ぼかした写真は、写真を消すと一緒に消える）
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

  -- さがす（設計判断 122）：選んだ・選ばれた記録と、一覧の候補（同じく on delete cascade では消えない）
  delete from public.picks where picker_id = p_user_id or target_id = p_user_id;
  delete from public.discover_lists where user_id = p_user_id;
end;
$$;

revoke all on function public.purge_user_data(uuid) from public, anon, authenticated;
grant execute on function public.purge_user_data(uuid) to service_role;
