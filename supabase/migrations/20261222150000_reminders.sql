-- =============================================================================
-- 取りこぼしを防ぐお知らせ3種（Notion #158。オーナーの判断 2026-12-22。設計判断 244）
--
--   expiring：AIマッチングの返事の期限まで24時間を切った（会話が終わり、まだ返事をしていない）。提案ごとに1回
--   signup  ：登録の途中で1日以上止まっている（質問票・あなたのAI・年齢確認の提出）。1人に1回だけ
--   inactive：しばらく開いておらず、あと2日以内に毎晩のAIマッチングが休みになる。30日に1回まで
--
-- どれも、使っている・登録しているサービスの連絡にとどめる（宣伝は書かない）。通知を止めた人には送らない。
-- 夜中に鳴らないよう、日本時間の8時から21時の間だけ取り出す。
-- 10分ごとの知らせのジョブ（message_notifications）が claim_reminders を呼ぶ。
-- =============================================================================

create table private.reminders (
  user_id uuid not null references public.profiles (user_id) on delete cascade,
  kind text not null,
  -- expiring は提案の ID。signup は空。inactive は送った日（日本時間）
  ref text not null default '',
  sent_at timestamptz not null default now(),
  constraint reminders_pkey primary key (user_id, kind, ref),
  constraint reminders_kind_check check (kind in ('expiring', 'signup', 'inactive'))
);
alter table private.reminders enable row level security;
revoke all on table private.reminders from public, anon, authenticated;
comment on table private.reminders is
  '取りこぼしを防ぐお知らせ（返事の期限の前・登録の途中・しばらく開いていない）を送った記録。同じ知らせを二度送らないために使う。サーバーだけが読み書きする（設計判断 244）';

-- -----------------------------------------------------------------------------
-- 知らせる相手を取り出し、送った記録を残す（人と種類ごとに1行）
--   refs：記録の鍵（送れなかったときに release_reminder へ渡す）
--   step：signup の残っている手続き（questionnaire・agent・age）
--   due_at：expiring はいちばん早い期限、inactive は毎晩のAIマッチングが休みになる時刻
-- -----------------------------------------------------------------------------
create function public.claim_reminders(
  p_limit integer default 200,
  p_include_push boolean default false,
  p_now timestamptz default now()
)
returns table (
  kind text,
  recipient_id uuid,
  email text,
  recipient_name text,
  refs text[],
  step text,
  due_at timestamptz,
  notified_at timestamptz,
  email_enabled boolean,
  push_tokens text[]
)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_hour integer := extract(hour from p_now at time zone 'Asia/Tokyo')::int;
  v_limit integer := greatest(coalesce(p_limit, 200), 0);
  v_inactive_days integer := coalesce(
    (select (s.value #>> '{}')::int from public.service_settings s
     where s.key = 'matching_inactive_days'), 7);
  v_prelaunch boolean := public.service_phase() = 'prelaunch';
begin
  if v_hour < 8 or v_hour >= 21 then
    return;
  end if;

  return query
  with reachable as (
    select p.user_id, p.display_name, p.status, p.created_at, p.last_active_at, p.consented_at,
           p.prefecture, p.questionnaire_completed_at, p.age_verified_at, p.auto_matching,
           p.reverification_requested_at,
           case when u.email is null then false else p.email_notifications end as mail_ok,
           u.email::text as email,
           case when p_include_push and p.push_notifications then
             coalesce((select array_agg(t.token order by t.last_seen_at desc)
                       from public.push_tokens t where t.user_id = p.user_id), '{}'::text[])
           else '{}'::text[] end as tokens
    from public.profiles p
    join auth.users u on u.id = p.user_id
    where p.status in ('onboarding', 'active', 'paused')
      and coalesce(u.raw_app_meta_data ->> 'role', '') <> 'operator'
      and not exists (select 1 from public.review_accounts ra where ra.user_id = p.user_id)
  ),
  -- 返事の期限まで24時間を切った AIマッチング
  expiring as (
    select r.user_id, pr.id::text as ref, null::text as step, pr.expires_at as due_at
    from public.proposals pr
    join reachable r on r.user_id = pr.user_id
    where pr.status = 'pending'
      and r.status in ('active', 'paused')
      and pr.talk_ends_at is not null and pr.talk_ends_at <= p_now
      and pr.expires_at > p_now and pr.expires_at <= p_now + interval '24 hours'
      -- 会話の終わりを知らせた直後には重ねない
      and coalesce(pr.ended_notified_at, pr.talk_ends_at) <= p_now - interval '6 hours'
      and not exists (select 1 from public.matches m where m.session_id = pr.session_id)
      and not exists (
        select 1 from public.agent_sessions s
        where s.id = pr.session_id and s.ended_reason in ('blocked', 'unavailable', 'flagged')
      )
      and not exists (
        select 1 from public.blocks b
        where (b.blocker_id = pr.user_id and b.blocked_id = pr.counterpart_id)
           or (b.blocker_id = pr.counterpart_id and b.blocked_id = pr.user_id)
      )
      and (r.mail_ok or cardinality(r.tokens) > 0)
      and not exists (
        select 1 from private.reminders x
        where x.user_id = pr.user_id and x.kind = 'expiring' and x.ref = pr.id::text
      )
    order by pr.expires_at
    limit v_limit
  ),
  -- 登録の途中で1日以上止まっている人（同意が済み、登録から14日以内。提供エリアの外の待機中・審査待ちは除く）
  signup as (
    select r.user_id, ''::text as ref,
           case when r.questionnaire_completed_at is null then 'questionnaire'
                when not exists (select 1 from public.agent_personas ap
                                 where ap.user_id = r.user_id and ap.is_active) then 'agent'
                else 'age' end as step,
           null::timestamptz as due_at
    from reachable r
    where r.status = 'onboarding'
      and r.consented_at is not null
      and r.last_active_at <= p_now - interval '1 day'
      and r.created_at > p_now - interval '14 days'
      and (r.prefecture is null or r.prefecture in (
        select jsonb_array_elements_text(s.value) from public.service_settings s
        where s.key = 'service_area_prefectures'))
      and not exists (select 1 from public.age_verifications av where av.user_id = r.user_id)
      -- 同じ受信箱で先に登録したアカウントがある人は、続きに進めないので知らせない（設計判断 185）
      and not exists (
        select 1
        from private.user_email_keys k
        join private.user_email_keys o on o.inbox_key = k.inbox_key and o.user_id <> k.user_id
        join public.profiles op on op.user_id = o.user_id and op.status <> 'deleted'
        where k.user_id = r.user_id and op.created_at < r.created_at
      )
      and (r.mail_ok or cardinality(r.tokens) > 0)
      and not exists (
        select 1 from private.reminders x where x.user_id = r.user_id and x.kind = 'signup'
      )
    order by r.last_active_at
    limit v_limit
  ),
  -- あと2日以内に、毎晩のAIマッチングが休みになる人（事前登録の間・お休み中・自動を止めている人は除く）
  inactive as (
    select r.user_id, ((p_now at time zone 'Asia/Tokyo')::date)::text as ref, null::text as step,
           r.last_active_at + make_interval(days => v_inactive_days) as due_at
    from reachable r
    where not v_prelaunch
      and v_inactive_days > 2
      and r.status = 'active'
      and r.auto_matching
      and r.age_verified_at is not null
      and r.reverification_requested_at is null
      and r.last_active_at <= p_now - make_interval(days => v_inactive_days - 2)
      and r.last_active_at > p_now - make_interval(days => v_inactive_days)
      and exists (select 1 from public.agent_personas ap where ap.user_id = r.user_id and ap.is_active)
      and (r.mail_ok or cardinality(r.tokens) > 0)
      -- 期限の知らせを同じ回に送る人・この1日に送った人には重ねない
      and not exists (select 1 from expiring e where e.user_id = r.user_id)
      and not exists (
        select 1 from private.reminders x
        where x.user_id = r.user_id
          and ((x.kind = 'inactive' and x.sent_at > p_now - interval '30 days')
               or (x.kind = 'expiring' and x.sent_at > p_now - interval '1 day'))
      )
    order by r.last_active_at
    limit v_limit
  ),
  due as (
    select 'expiring'::text as kind, e.* from expiring e
    union all select 'signup'::text, s.* from signup s
    union all select 'inactive'::text, i.* from inactive i
  ),
  -- 同時に動いたジョブが先に記録していたら、こちらは送らない
  marked as (
    insert into private.reminders as x (user_id, kind, ref, sent_at)
    select d.user_id, d.kind, d.ref, p_now from due d
    on conflict on constraint reminders_pkey do nothing
    returning x.user_id, x.kind, x.ref
  )
  select d.kind, d.user_id, r.email, r.display_name,
         array_agg(d.ref order by d.due_at, d.ref), min(d.step), min(d.due_at), p_now,
         r.mail_ok, r.tokens
  from due d
  join marked mk on mk.user_id = d.user_id and mk.kind = d.kind and mk.ref = d.ref
  join reachable r on r.user_id = d.user_id
  group by d.kind, d.user_id, r.email, r.display_name, r.mail_ok, r.tokens;
end;
$$;
comment on function public.claim_reminders(integer, boolean, timestamptz) is
  '取りこぼしを防ぐお知らせ（返事の期限の24時間前・登録の途中・しばらく開いていない）を送る相手を取り出し、送った記録を残す。日本時間の8時から21時だけ。ワーカーだけが呼ぶ（設計判断 244）';

-- 届けられなかった知らせの記録を消す（次の回にもう一度取り出す）
create function public.release_reminder(
  p_user_id uuid,
  p_kind text,
  p_refs text[],
  p_notified_at timestamptz
)
returns void
language sql
security definer
set search_path = ''
as $$
  delete from private.reminders x
  where x.user_id = p_user_id
    and x.kind = p_kind
    and x.ref = any (p_refs)
    and x.sent_at = p_notified_at;
$$;
comment on function public.release_reminder(uuid, text, text[], timestamptz) is
  '届けられなかった知らせの記録を消す（次の回にもう一度送る）。ワーカーだけが呼ぶ（設計判断 244）';

revoke all on function public.claim_reminders(integer, boolean, timestamptz) from public, anon, authenticated;
revoke all on function public.release_reminder(uuid, text, text[], timestamptz) from public, anon, authenticated;
grant execute on function public.claim_reminders(integer, boolean, timestamptz) to service_role;
grant execute on function public.release_reminder(uuid, text, text[], timestamptz) to service_role;
