-- =============================================================================
-- サキニ：アプリのプッシュ通知（Notion #75・設計判断 102）
--   アプリが Expo のプッシュ通知の宛先（push token）を登録し、ワーカーが Expo のプッシュ通知サービスへ送る。
--   AIマッチングのお知らせと、未読のメッセージのお知らせを、メールに加えてアプリにも届ける。
--   本人は設定（profiles.push_notifications）で止められる。宛先は利用者からは読めない
--   （API がサービスロールで登録・削除する）。退会で消し、届かなくなった宛先はワーカーが消す
-- =============================================================================

alter table public.profiles
  add column push_notifications boolean not null default true;
comment on column public.profiles.push_notifications is
  'アプリのプッシュ通知（AIマッチング・メッセージ）。本人が設定で止められる（設計判断 102）';
grant update (push_notifications) on public.profiles to authenticated;

create table public.push_tokens (
  token text primary key check (char_length(token) between 10 and 200),
  user_id uuid not null references public.profiles (user_id) on delete cascade,
  platform text not null check (platform in ('android', 'ios')),
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);
comment on table public.push_tokens is
  'アプリのプッシュ通知の宛先（Expo の push token。設計判断 102。サーバーだけが読み書きする）';

create index push_tokens_user_idx on public.push_tokens (user_id, last_seen_at desc);

alter table public.push_tokens enable row level security;
revoke all on public.push_tokens from anon, authenticated;

-- -----------------------------------------------------------------------------
-- 宛先の登録：同じ端末で別のアカウントにログインし直したら、宛先をその人に移す。
-- 1人の端末は新しい順に10台まで（古いものから消す）
-- -----------------------------------------------------------------------------
create or replace function public.register_push_token(p_user_id uuid, p_token text, p_platform text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.push_tokens (token, user_id, platform)
  values (p_token, p_user_id, p_platform)
  on conflict (token) do update
    set user_id = excluded.user_id, platform = excluded.platform, last_seen_at = now();

  delete from public.push_tokens t
  where t.user_id = p_user_id
    and t.token not in (
      select k.token
      from public.push_tokens k
      where k.user_id = p_user_id
      order by k.last_seen_at desc, k.created_at desc
      limit 10
    );
end;
$$;
comment on function public.register_push_token(uuid, text, text) is
  'アプリのプッシュ通知の宛先を登録する（API がログインした本人の分だけ呼ぶ。設計判断 102）';

-- ログアウトのときに、その端末の宛先を消す（本人の宛先だけ）
create or replace function public.unregister_push_token(p_user_id uuid, p_token text)
returns void
language sql
security definer
set search_path = ''
as $$
  delete from public.push_tokens where token = p_token and user_id = p_user_id;
$$;
comment on function public.unregister_push_token(uuid, text) is
  'ログアウトした端末の、プッシュ通知の宛先を消す（設計判断 102）';

-- AIマッチングのお知らせの宛先：プッシュ通知をオンにしている、利用中（お休みを含む）の人の端末
create or replace function public.list_push_targets(p_user_ids uuid[])
returns table (user_id uuid, token text)
language sql
stable
security definer
set search_path = ''
as $$
  select t.user_id, t.token
  from public.push_tokens t
  join public.profiles p on p.user_id = t.user_id
  where t.user_id = any(p_user_ids)
    and p.push_notifications
    and p.status in ('active', 'paused')
  order by t.user_id, t.last_seen_at desc;
$$;
comment on function public.list_push_targets(uuid[]) is
  'プッシュ通知を送る宛先（通知をオンにしている、利用中の人の端末。ワーカーだけが使う）';

-- 届かなくなった宛先（アプリを消した端末など。Expo の DeviceNotRegistered）を消す
create or replace function public.delete_push_tokens(p_tokens text[])
returns integer
language sql
security definer
set search_path = ''
as $$
  with deleted as (
    delete from public.push_tokens where token = any(p_tokens) returning 1
  )
  select count(*)::integer from deleted;
$$;
comment on function public.delete_push_tokens(text[]) is
  '届かなくなったプッシュ通知の宛先を消す（ワーカーだけが使う）';

-- -----------------------------------------------------------------------------
-- 未読のメッセージのお知らせ：p_include_push のとき、メールの通知を止めていても、プッシュ通知を
-- オンにしていて宛先のある人を含め、メールを送ってよいか（email_enabled）とプッシュ通知の宛先を返す。
-- 前の版（20261124090000_message_notifications.sql）と同じ呼び方（p_include_push なし）では、
-- これまでどおりメールの通知をオンにしている人だけを返す（前の版のワーカーが、止めた人にメールを送らないように）
-- -----------------------------------------------------------------------------
drop function public.claim_message_notifications(interval, integer);

create function public.claim_message_notifications(
  p_delay interval default interval '15 minutes',
  p_limit integer default 200,
  p_include_push boolean default false
)
returns table (
  match_id uuid,
  recipient_id uuid,
  email text,
  recipient_name text,
  counterpart_name text,
  unread_count integer,
  notified_at timestamptz,
  email_enabled boolean,
  push_tokens text[]
)
language sql
security definer
set search_path = ''
as $$
  with due as (
    select m.id, side.is_a, side.recipient, side.counterpart, side.last_read
    from public.matches m
    cross join lateral (values
      (true, m.user_a, m.user_b, m.a_last_read_at, m.a_notified_at),
      (false, m.user_b, m.user_a, m.b_last_read_at, m.b_notified_at)
    ) as side (is_a, recipient, counterpart, last_read, notified)
    join public.profiles p on p.user_id = side.recipient
    where m.status = 'active'
      and (p.email_notifications
           or (p_include_push and p.push_notifications
               and exists (select 1 from public.push_tokens t where t.user_id = side.recipient)))
      and p.status in ('active', 'paused')
      and (side.notified is null or side.notified <= coalesce(side.last_read, '-infinity'::timestamptz))
      and exists (
        select 1
        from public.messages msg
        where msg.match_id = m.id
          and msg.sender_id = side.counterpart
          and msg.created_at > coalesce(side.last_read, '-infinity'::timestamptz)
          and msg.created_at <= now() - p_delay
      )
      and not exists (
        select 1
        from public.blocks b
        where (b.blocker_id = side.recipient and b.blocked_id = side.counterpart)
           or (b.blocker_id = side.counterpart and b.blocked_id = side.recipient)
      )
    order by m.id, side.is_a desc
    limit greatest(p_limit, 0)
  ),
  due_match as (
    select d.id, bool_or(d.is_a) as notify_a, bool_or(not d.is_a) as notify_b
    from due d
    group by d.id
  ),
  -- 行を書き換える直前に条件をもう一度確かめる（先に動いた方が知らせていたら、こちらは知らせない）
  marked as (
    update public.matches m
    set a_notified_at = case
          when dm.notify_a and (m.a_notified_at is null
            or m.a_notified_at <= coalesce(m.a_last_read_at, '-infinity'::timestamptz)) then now()
          else m.a_notified_at end,
        b_notified_at = case
          when dm.notify_b and (m.b_notified_at is null
            or m.b_notified_at <= coalesce(m.b_last_read_at, '-infinity'::timestamptz)) then now()
          else m.b_notified_at end
    from due_match dm
    where m.id = dm.id
    returning m.id, m.a_notified_at = now() as a_marked, m.b_notified_at = now() as b_marked
  )
  select d.id, d.recipient, u.email::text, rp.display_name, cp.display_name,
         (select count(*)::integer
          from public.messages msg
          where msg.match_id = d.id
            and msg.sender_id = d.counterpart
            and msg.created_at > coalesce(d.last_read, '-infinity'::timestamptz)),
         now(),
         rp.email_notifications,
         case when p_include_push and rp.push_notifications then
           coalesce((select array_agg(t.token order by t.last_seen_at desc)
                     from public.push_tokens t
                     where t.user_id = d.recipient), '{}'::text[])
         else '{}'::text[] end
  from due d
  join marked mk on mk.id = d.id and ((d.is_a and mk.a_marked) or (not d.is_a and mk.b_marked))
  join auth.users u on u.id = d.recipient
  join public.profiles rp on rp.user_id = d.recipient
  join public.profiles cp on cp.user_id = d.counterpart
  where u.email is not null;
$$;

comment on function public.claim_message_notifications(interval, integer, boolean) is
  '未読のメッセージを知らせる相手を取り出し、知らせた時刻を記録する（メールとプッシュ通知。ワーカーだけが使う）';

revoke all on function public.claim_message_notifications(interval, integer, boolean)
  from public, anon, authenticated;
grant execute on function public.claim_message_notifications(interval, integer, boolean) to service_role;

revoke all on function public.register_push_token(uuid, text, text) from public, anon, authenticated;
revoke all on function public.unregister_push_token(uuid, text) from public, anon, authenticated;
revoke all on function public.list_push_targets(uuid[]) from public, anon, authenticated;
revoke all on function public.delete_push_tokens(text[]) from public, anon, authenticated;
grant execute on function public.register_push_token(uuid, text, text) to service_role;
grant execute on function public.unregister_push_token(uuid, text) to service_role;
grant execute on function public.list_push_targets(uuid[]) to service_role;
grant execute on function public.delete_push_tokens(text[]) to service_role;

-- -----------------------------------------------------------------------------
-- 退会：プッシュ通知の宛先も消す（前の版は 20261125160000_account_signals.sql）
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
end;
$$;

revoke all on function public.purge_user_data(uuid) from public, anon, authenticated;
grant execute on function public.purge_user_data(uuid) to service_role;
