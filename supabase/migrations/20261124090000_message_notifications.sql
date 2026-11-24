-- =============================================================================
-- メッセージのメール通知（設計判断 64）
-- 新しいメッセージを15分読まなかった人に、メールで1回知らせる。同じお相手からは、読むまで次のメールを送らない。
-- 送るのはワーカーの定期のジョブ（sakini_worker.message_notifications。EventBridge Scheduler が10分ごとに起動）
-- =============================================================================

alter table public.matches
  add column a_notified_at timestamptz,
  add column b_notified_at timestamptz;

comment on column public.matches.a_notified_at is
  'user_a に未読のメッセージをメールで知らせた時刻。最後に読んだ時刻より後なら、読むまで次は送らない';
comment on column public.matches.b_notified_at is
  'user_b に未読のメッセージをメールで知らせた時刻。最後に読んだ時刻より後なら、読むまで次は送らない';

-- -----------------------------------------------------------------------------
-- 知らせる相手を取り出し、知らせた時刻を記録する（同時に2つ動いても、二重に送らない）
--   対象：利用中の本マッチングで、お相手のメッセージを p_delay より長く読んでいない人。
--         メールの通知がオン、利用中かお休み中、お互いにブロックしていない、前回知らせてから読んでいる
-- -----------------------------------------------------------------------------
create or replace function public.claim_message_notifications(
  p_delay interval default interval '15 minutes',
  p_limit integer default 200
)
returns table (
  match_id uuid,
  recipient_id uuid,
  email text,
  recipient_name text,
  counterpart_name text,
  unread_count integer,
  notified_at timestamptz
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
      and p.email_notifications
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
         now()
  from due d
  join marked mk on mk.id = d.id and ((d.is_a and mk.a_marked) or (not d.is_a and mk.b_marked))
  join auth.users u on u.id = d.recipient
  join public.profiles rp on rp.user_id = d.recipient
  join public.profiles cp on cp.user_id = d.counterpart
  where u.email is not null;
$$;

comment on function public.claim_message_notifications(interval, integer) is
  '未読のメッセージをメールで知らせる相手を取り出し、知らせた時刻を記録する（ワーカーだけが使う）';

-- 送れなかったときは記録を戻し、次の回にもう一度送る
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
$$;

comment on function public.release_message_notification(uuid, uuid, timestamptz) is
  'メッセージの通知を送れなかったとき、知らせた記録を戻す（ワーカーだけが使う）';

revoke all on function public.claim_message_notifications(interval, integer) from public, anon, authenticated;
revoke all on function public.release_message_notification(uuid, uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.claim_message_notifications(interval, integer) to service_role;
grant execute on function public.release_message_notification(uuid, uuid, timestamptz) to service_role;
