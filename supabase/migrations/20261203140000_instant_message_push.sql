-- =============================================================================
-- サキニ：新着メッセージをすぐプッシュ通知で知らせる（設計判断 178）
--
-- これまでは、メッセージを15分読まなかった人に、10分ごとのジョブ（sakini_worker.message_notifications）が
-- メールとプッシュ通知を送っていた（設計判断 64・102）。これからは、送れた直後に送った人の画面（Web・アプリ）が
-- 画面の API（POST /api/messages/{id}/notify）に知らせ、API がお相手の端末へすぐプッシュ通知を送る。
-- メールは今のまま15分後。プッシュ通知も、読むまで同じお相手からは次を送らない（メールと同じ決まり）。
--
-- プッシュ通知を送った時刻は、利用者から読めない private.message_pushes に置く（matches の列にすると、
-- 当事者がお相手のプッシュ通知の設定を読めてしまう）。すぐの通知と10分ごとのジョブのどちらが送っても記録し、
-- 読むまでに送るプッシュ通知は1回だけにする。すぐの通知が届けられなかったときは記録を戻し、
-- 10分ごとのジョブが15分後に送る（直したアプリを出すまで、前の版のアプリから送った分もジョブが送る）
-- =============================================================================

create table private.message_pushes (
  match_id uuid not null references public.matches (id) on delete cascade,
  recipient_id uuid not null,
  pushed_at timestamptz not null,
  constraint message_pushes_pkey primary key (match_id, recipient_id)
);
comment on table private.message_pushes is
  '本マッチングのメッセージを、お相手の端末へプッシュ通知で知らせた時刻（最後に読んだ時刻より後なら、読むまで次は送らない。サーバーだけが読み書きする。設計判断 178）';

-- -----------------------------------------------------------------------------
-- すぐのプッシュ通知：送った本人（p_sender_id。API がログインを確かめた人）の、送ったばかりのメッセージについて、
-- お相手に知らせてよければ、知らせた時刻を記録して宛先を返す（何度呼ばれても、読むまでに1回だけ返す）。
--   知らせる相手：利用中の本マッチングのお相手で、このメッセージをまだ読んでおらず、読んでからまだプッシュ通知を
--   受け取っていない人。プッシュ通知をオンにした利用中（お休み中を含む）の人で、お互いにブロックしていない
--   送ってから10分より後に呼ばれたら知らせない（古いメッセージで、あとから通知を出させない）
-- -----------------------------------------------------------------------------
create or replace function public.claim_message_push(p_sender_id uuid, p_message_id uuid)
returns table (
  match_id uuid,
  recipient_id uuid,
  counterpart_name text,
  unread_count integer,
  pushed_at timestamptz,
  push_tokens text[]
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_match_id uuid;
  v_sent_at timestamptz;
  v_recipient uuid;
  v_last_read timestamptz;
  v_tokens text[];
begin
  select msg.match_id, msg.created_at
    into v_match_id, v_sent_at
  from public.messages msg
  where msg.id = p_message_id
    and msg.sender_id = p_sender_id
    and msg.created_at > now() - interval '10 minutes';
  if not found then
    return;
  end if;

  select case when m.user_a = p_sender_id then m.user_b else m.user_a end,
         case when m.user_a = p_sender_id then m.b_last_read_at else m.a_last_read_at end
    into v_recipient, v_last_read
  from public.matches m
  where m.id = v_match_id
    and m.status = 'active'
    and p_sender_id in (m.user_a, m.user_b);
  if not found or v_sent_at <= coalesce(v_last_read, '-infinity'::timestamptz) then
    return;
  end if;

  if not exists (
       select 1 from public.profiles p
       where p.user_id = v_recipient and p.push_notifications and p.status in ('active', 'paused'))
     or exists (
       select 1 from public.blocks b
       where (b.blocker_id = v_recipient and b.blocked_id = p_sender_id)
          or (b.blocker_id = p_sender_id and b.blocked_id = v_recipient)) then
    return;
  end if;

  select coalesce(array_agg(t.token order by t.last_seen_at desc), '{}'::text[])
    into v_tokens
  from public.push_tokens t
  where t.user_id = v_recipient;
  if cardinality(v_tokens) = 0 then
    return;
  end if;

  -- 読んでからまだ送っていなければ、送った時刻を記録する（同時に呼ばれても、10分ごとのジョブと重なっても1回だけ）
  insert into private.message_pushes as mp (match_id, recipient_id, pushed_at)
  values (v_match_id, v_recipient, now())
  on conflict on constraint message_pushes_pkey do update
    set pushed_at = excluded.pushed_at
    where mp.pushed_at <= coalesce(v_last_read, '-infinity'::timestamptz);
  if not found then
    return;
  end if;

  return query
  select v_match_id,
         v_recipient,
         sp.display_name,
         (select count(*)::integer
          from public.messages msg
          where msg.match_id = v_match_id
            and msg.sender_id = p_sender_id
            and msg.created_at > coalesce(v_last_read, '-infinity'::timestamptz)),
         now(),
         v_tokens
  from public.profiles sp
  where sp.user_id = p_sender_id;
end;
$$;
comment on function public.claim_message_push(uuid, uuid) is
  '送ったばかりのメッセージを、お相手の端末へすぐプッシュ通知で知らせてよければ、送った時刻を記録して宛先を返す（API が送った本人を確かめて呼ぶ。設計判断 178）';

-- すぐの通知が届けられなかったとき、送った記録を戻す（10分ごとのジョブが15分後に送る）
create or replace function public.release_message_push(
  p_match_id uuid,
  p_recipient_id uuid,
  p_pushed_at timestamptz
)
returns void
language sql
security definer
set search_path = ''
as $$
  delete from private.message_pushes mp
  where mp.match_id = p_match_id and mp.recipient_id = p_recipient_id and mp.pushed_at = p_pushed_at;
$$;
comment on function public.release_message_push(uuid, uuid, timestamptz) is
  'すぐのプッシュ通知が届けられなかったとき、送った記録を戻す（設計判断 178）';

-- -----------------------------------------------------------------------------
-- 10分ごとのジョブ（前の版は 20261125180000_push_notifications.sql）：プッシュ通知は、読んでからまだ送っていない
-- （すぐの通知でも送っていない）人にだけ送り、送った時刻を記録する。メールは今のまま。
-- メールを止めていて、すぐの通知でもう知らせた人は取り出さない（送るものがなく、毎回取り出し直さないように）
-- -----------------------------------------------------------------------------
create or replace function public.claim_message_notifications(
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
    select m.id, side.is_a, side.recipient, side.counterpart, side.last_read,
           (p_include_push and p.push_notifications
            and (mp.pushed_at is null or mp.pushed_at <= coalesce(side.last_read, '-infinity'::timestamptz))
            and exists (select 1 from public.push_tokens t where t.user_id = side.recipient)) as push
    from public.matches m
    cross join lateral (values
      (true, m.user_a, m.user_b, m.a_last_read_at, m.a_notified_at),
      (false, m.user_b, m.user_a, m.b_last_read_at, m.b_notified_at)
    ) as side (is_a, recipient, counterpart, last_read, notified)
    join public.profiles p on p.user_id = side.recipient
    left join private.message_pushes mp on mp.match_id = m.id and mp.recipient_id = side.recipient
    where m.status = 'active'
      and (p.email_notifications
           or (p_include_push and p.push_notifications
               and (mp.pushed_at is null or mp.pushed_at <= coalesce(side.last_read, '-infinity'::timestamptz))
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
  ),
  claimed as (
    select d.*
    from due d
    join marked mk on mk.id = d.id and ((d.is_a and mk.a_marked) or (not d.is_a and mk.b_marked))
  ),
  -- プッシュ通知を送る人に、送った時刻を記録する（すぐの通知が先に送っていたら、こちらは送らない）
  pushed as (
    insert into private.message_pushes as mp (match_id, recipient_id, pushed_at)
    select c.id, c.recipient, now()
    from claimed c
    where c.push
    on conflict on constraint message_pushes_pkey do update
      set pushed_at = excluded.pushed_at
      where mp.pushed_at <= coalesce(
        (select case when m.user_a = mp.recipient_id then m.a_last_read_at else m.b_last_read_at end
         from public.matches m
         where m.id = mp.match_id),
        '-infinity'::timestamptz)
    returning mp.match_id, mp.recipient_id
  )
  select c.id, c.recipient, u.email::text, rp.display_name, cp.display_name,
         (select count(*)::integer
          from public.messages msg
          where msg.match_id = c.id
            and msg.sender_id = c.counterpart
            and msg.created_at > coalesce(c.last_read, '-infinity'::timestamptz)),
         now(),
         rp.email_notifications,
         case when exists (select 1 from pushed pu where pu.match_id = c.id and pu.recipient_id = c.recipient) then
           coalesce((select array_agg(t.token order by t.last_seen_at desc)
                     from public.push_tokens t
                     where t.user_id = c.recipient), '{}'::text[])
         else '{}'::text[] end
  from claimed c
  join auth.users u on u.id = c.recipient
  join public.profiles rp on rp.user_id = c.recipient
  join public.profiles cp on cp.user_id = c.counterpart
  where u.email is not null;
$$;

comment on function public.claim_message_notifications(interval, integer, boolean) is
  '未読のメッセージを知らせる相手を取り出し、知らせた時刻を記録する（メールと、読んでからまだ送っていない人へのプッシュ通知。ワーカーだけが使う。設計判断 64・102・178）';

-- 10分ごとのジョブが届けられなかった分は、知らせた記録と、同じときに付けたプッシュ通知の記録を戻す
-- （前の版は 20261124090000_message_notifications.sql。すぐの通知の記録は時刻が違うので消さない）
create or replace function public.release_message_notification(
  p_match_id uuid,
  p_recipient_id uuid,
  p_notified_at timestamptz
)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.matches
  set a_notified_at = case
        when user_a = p_recipient_id and a_notified_at = p_notified_at then null
        else a_notified_at end,
      b_notified_at = case
        when user_b = p_recipient_id and b_notified_at = p_notified_at then null
        else b_notified_at end
  where id = p_match_id;

  delete from private.message_pushes mp
  where mp.match_id = p_match_id and mp.recipient_id = p_recipient_id and mp.pushed_at = p_notified_at;
$$;

comment on function public.release_message_notification(uuid, uuid, timestamptz) is
  'メッセージの通知を送れなかったとき、知らせた記録（と、同じときに付けたプッシュ通知の記録）を戻す（ワーカーだけが使う）';

revoke all on function public.claim_message_push(uuid, uuid) from public, anon, authenticated;
revoke all on function public.release_message_push(uuid, uuid, timestamptz) from public, anon, authenticated;
revoke all on function public.claim_message_notifications(interval, integer, boolean) from public, anon, authenticated;
revoke all on function public.release_message_notification(uuid, uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.claim_message_push(uuid, uuid) to service_role;
grant execute on function public.release_message_push(uuid, uuid, timestamptz) to service_role;
grant execute on function public.claim_message_notifications(interval, integer, boolean) to service_role;
grant execute on function public.release_message_notification(uuid, uuid, timestamptz) to service_role;

-- 回数制限：送ったメッセージをすぐ知らせる API（送るたびに画面が呼ぶ。メッセージの送信と同じ1分に30回まで）
insert into private.rate_limit_rules (name, max_count, window_seconds, description) values
  ('messagePush', 30, 60, '送ったメッセージを、お相手の端末へすぐプッシュ通知で知らせる（送るたびに画面が呼ぶ。メッセージの送信と同じ1分に30回まで。知らせるのは読むまでに1回だけ。設計判断 178）');
