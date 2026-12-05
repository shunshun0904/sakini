-- =============================================================================
-- サキニ：AIマッチングのあと、数晩かけて AI どうしが話す（流れの作り直し。オーナーの判断 2026-12-04。設計判断 197）
--
-- これまで：毎晩、AI どうしが1回で12発言を話し、2人の AI が「合う」と判定した組だけに提案（AIマッチング）を出していた。
--   組を選ぶときに相性を見ているのに、会話のあとでもう一度合うかを判定するので、AIマッチングを2回しているのと
--   変わらず、AI どうしの会話に意味がなかった。
-- これから：AIマッチング（組を選ぶ）→ AI どうしの数晩の会話 → 人が会話を見て本マッチングを決める
--   ・組を選んだ晩に提案を作り、最初の発言が見えたときから2人に見せて知らせる（会話のあとの判定で止めない）
--   ・会話は3晩（1晩6発言。plan_limits の talk_days・turns_per_day）。毎晩1時ごろのバッチが、その晩の発言を
--     まとめて作り、見える時刻（visible_at）を割り当てる（深夜1〜6時を除き、3分の2を19時〜翌1時に。
--     service_settings の talk_schedule）。本人は見える時刻を過ぎた発言だけを読める（RLS）
--   ・いいねは2晩目の6時から（likes_from）。見送りはいつでも。返事の期限は、会話が終わってから72時間
--   ・会話が終わったら「AIの感想」（2人の AI の判定の理由と相性の目安）を見せる
--   ・不適切な内容（勧誘・差別・性的な内容・攻撃的な言い方・18歳未満の疑い）は、毎晩、発言を見せる前に確かめる。
--     見つかった晩の発言は本人に見せずに残し（運営だけが見る）、会話を終えて、返事を待っている提案を期限切れにする
--     （これまで見つかった会話から提案を作らなかったのと同じ。1晩目なら AIマッチングを作らない。運営に知らせる。
--     設計判断 101）。勧誘の前ぶれは知らせるだけで、会話は続ける（設計判断 104）
--   ・2人ともいいねしたら本マッチングにして、AI どうしの会話を止める。ブロック・利用停止・退会でも止める。
--     見送りでは止めない（見送ったことがお相手に分からないように）
--   ・毎晩の自動のAIマッチングは一晩2人（plan_limits.daily_sessions。紹介の特典は2倍の4人）。
--     本人が設定で止められる（profiles.auto_matching。さがすと途中の会話は続く）
--
-- 前の流れの会話（complete_agent_session で1回で話し終えたもの）は、新しい列の既定値（talk_days = 1、
-- turns_per_day・opens_at などが null）のまま、これまでどおりに扱う（ワーカーを入れ替えるまで、前のワーカーが使う）。
-- 'talking'（会話の途中）は 20261205100000_talk_status.sql で足した（enum に足した値は、同じトランザクションでは使えない）
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. 会話の長さ（プランごと）と、毎晩の自動のAIマッチングの人数
--   max_turns（12）はサンプル会話（1回で話す）に使うので変えない
-- -----------------------------------------------------------------------------
alter table public.plan_limits
  add column talk_days smallint not null default 3 check (talk_days between 1 and 14),
  add column turns_per_day smallint not null default 6 check (turns_per_day between 2 and 20);
comment on column public.plan_limits.talk_days is 'AIマッチングのあと、AI どうしが何晩話すか（設計判断 197）';
comment on column public.plan_limits.turns_per_day is 'AI どうしが1晩に話す発言の数（2人あわせて。設計判断 197）';
comment on column public.plan_limits.daily_sessions is
  '1晩に新しく始める AI どうしの会話（AIマッチング）の上限。続きの晩の会話は数えない（設計判断 197）';

update public.plan_limits set daily_sessions = 2 where plan = 'free';

-- -----------------------------------------------------------------------------
-- 2. 発言を見せる時刻の決まり（運営の設定。日本時間）
--   ワーカーが、その晩の発言に見える時刻を割り当てるのに使う。DB は、いいねを受け付け始める時刻
--   （likes_open_day 晩目の quiet_end_hour 時）と、会話の途中を知らせるプッシュ通知の時間帯（evening_start_hour 時から）に使う
-- -----------------------------------------------------------------------------
insert into public.service_settings (key, value, description) values
  ('talk_schedule',
   '{"quiet_start_hour": 1, "quiet_end_hour": 6, "evening_start_hour": 19, "evening_share": 0.67, "min_gap_minutes": 10, "likes_open_day": 2}',
   'AI どうしの数晩の会話（設計判断 197。日本時間）：発言を見せない深夜（quiet_start_hour 時〜quiet_end_hour 時）、'
   '夜の時間帯（evening_start_hour 時〜翌 quiet_start_hour 時）とそこに見せる発言の割合（evening_share）、'
   '発言の間の最小の間隔（min_gap_minutes 分）、いいねを受け付け始める晩（likes_open_day 晩目の quiet_end_hour 時から）')
on conflict (key) do nothing;

-- -----------------------------------------------------------------------------
-- 3. 毎晩の自動のAIマッチングを自分で止める
--   止めると、毎晩の自動のAIマッチングで、選ぶ側にも選ばれる側にもならない（ワーカーが外す。候補の関数は列で返す）。
--   さがすで選ぶ・選ばれる会話と、途中の会話は続く。お休み（status = 'paused'）は、これまでどおり新しいことを全部止める
-- -----------------------------------------------------------------------------
alter table public.profiles add column auto_matching boolean not null default true;
comment on column public.profiles.auto_matching is
  '毎晩の自動のAIマッチングを受けるか（本人が設定で止められる。さがすと途中の会話は続く。設計判断 197）';
grant update (auto_matching) on public.profiles to authenticated;

-- -----------------------------------------------------------------------------
-- 4. 会話（agent_sessions）：何晩目まで話したか
-- -----------------------------------------------------------------------------
alter table public.agent_sessions
  add column talk_days smallint not null default 1 check (talk_days between 1 and 14),
  add column turns_per_day smallint check (turns_per_day between 2 and 20),
  add column days_done smallint not null default 0 check (days_done >= 0),
  add column last_talk_on date,
  add column talk_started_on date,
  add column ended_reason text
    check (ended_reason in ('completed', 'matched', 'blocked', 'unavailable', 'failed', 'flagged')),
  add column proposal_ttl_hours integer check (proposal_ttl_hours > 0),
  add constraint agent_sessions_days_done_within check (days_done <= talk_days);
comment on column public.agent_sessions.talk_days is
  '何晩話すか（1晩目を始めるときに、ワーカーがプランから入れる。前の流れの会話は 1。設計判断 197）';
comment on column public.agent_sessions.turns_per_day is
  '1晩の発言の数（1晩目を始めるときに、ワーカーがプランから入れる。前の流れの会話は null。設計判断 197）';
comment on column public.agent_sessions.days_done is '発言を残し終えた晩の数（設計判断 197）';
comment on column public.agent_sessions.last_talk_on is '最後に発言を残した晩のバッチの日（設計判断 197）';
comment on column public.agent_sessions.talk_started_on is '1晩目の発言を残したバッチの日（設計判断 197）';
comment on column public.agent_sessions.ended_reason is
  '数晩の会話を終えた理由：completed（話し終えた）・matched（本マッチングになった）・blocked（ブロック）・'
  'unavailable（利用停止・退会など）・failed（発言を作れなかった）・flagged（不適切な内容が見つかった。設計判断 101）。'
  '本人には見せない（ブロックが分からないように。設計判断 197）';
comment on column public.agent_sessions.proposal_ttl_hours is
  '会話が終わってから返事を待つ時間（途中で会話を終えたときに使う。設計判断 197）';

create index agent_sessions_talking_idx on public.agent_sessions (last_talk_on) where status = 'talking';

-- 本人（authenticated）が読める列を絞る：終えた理由（ブロックなど）・失敗の内容・使ったトークンは見せない。
-- 本人の画面は会話を直接読まない（提案・発言・判定を読む）。判定のポリシー（agent_judgments_select_own_side）と
-- my_recent_likeness_ratings（security invoker）が使う列だけを残す
revoke select on public.agent_sessions from authenticated;
grant select (id, user_a, user_b, persona_a_id, persona_b_id, created_at) on public.agent_sessions to authenticated;

-- -----------------------------------------------------------------------------
-- 5. 発言（agent_messages）：何晩目の発言か（day）と、本人に見せる時刻（visible_at）。
--   不適切な内容が見つかった晩の発言は、見せる時刻を null にして残す（本人には見せない。運営だけが見る）。
--   AI の判定（agent_judgments）にも見せる時刻を付ける（会話が終わったときに「AIの感想」として見せる）。
--   前の流れの発言と判定は、作った時刻から見える
-- -----------------------------------------------------------------------------
alter table public.agent_messages
  add column day smallint not null default 1 check (day between 1 and 14),
  add column visible_at timestamptz default now();
update public.agent_messages set visible_at = created_at;
comment on column public.agent_messages.day is '何晩目の発言か（前の流れの会話は 1。設計判断 197）';
comment on column public.agent_messages.visible_at is
  '本人に見せる時刻（バッチがその晩の発言に割り当てる。これより前は本人も読めない。設計判断 197）。'
  'null は本人に見せない発言（不適切な内容が見つかった晩。運営だけが見る。設計判断 101）';
create index agent_messages_session_visible_idx on public.agent_messages (session_id, visible_at);

alter table public.agent_judgments add column visible_at timestamptz not null default now();
update public.agent_judgments set visible_at = created_at;
comment on column public.agent_judgments.visible_at is
  '本人に見せる時刻（数晩の会話は、最後の発言が見える時刻。「AIの感想」として見せる。設計判断 197）';
grant select (visible_at) on public.agent_judgments to authenticated;

-- -----------------------------------------------------------------------------
-- 6. 提案（proposals）：AIマッチングは1晩目の発言を残したときに作り、最初の発言が見えたときから本人に見せる
--   期限（expires_at）は、会話が終わるまでは見込み（最後の晩の終わりから72時間）。終わったら talk_ends_at から72時間。
--   相性の目安（compatibility）は最後の晩に残すが、画面では会話が終わってから見せる（list_my_proposals も同じ）
-- -----------------------------------------------------------------------------
alter table public.proposals
  add column opens_at timestamptz,
  add column likes_from timestamptz,
  add column talk_ends_at timestamptz,
  add column opened_notified_at timestamptz,
  add column ended_notified_at timestamptz;
comment on column public.proposals.opens_at is
  '本人に見せ始める時刻（最初の発言が見える時刻。これより前は、本人も AIマッチングがあることを知らない。前の流れは null。設計判断 197）';
comment on column public.proposals.likes_from is
  'いいねを受け付け始める時刻（2晩目の6時。見送りはいつでも。前の流れは null。設計判断 197）';
comment on column public.proposals.talk_ends_at is
  'AI どうしの会話が終わる時刻（最後の発言が見える時刻。AIの感想もこのときから見せる。途中で止めたときは、最後に見えた発言の時刻。設計判断 197）';
comment on column public.proposals.opened_notified_at is 'AIマッチングの始まりを知らせた時刻（10分ごとのジョブ。設計判断 197）';
comment on column public.proposals.ended_notified_at is 'AI どうしの会話の終わりを知らせた時刻（10分ごとのジョブ。設計判断 197）';

create index proposals_opens_at_unnotified_idx on public.proposals (opens_at)
  where opened_notified_at is null and opens_at is not null;
create index proposals_talk_ends_at_unnotified_idx on public.proposals (talk_ends_at)
  where ended_notified_at is null and talk_ends_at is not null;

-- -----------------------------------------------------------------------------
-- 7. 本人に見せる範囲（RLS）
--   提案は、最初の発言が見えてから。発言と AI の判定は、見える時刻を過ぎてから。
--   提案を参照するほかのポリシー（会話・写真・通報・ブロック・AI の内容の報告）は、提案の RLS をとおして同じになる
-- -----------------------------------------------------------------------------
alter policy proposals_select_own on public.proposals
  using (user_id = (select auth.uid()) and (opens_at is null or opens_at <= now()));
comment on policy proposals_select_own on public.proposals is
  '本人宛てのみ参照。数晩の会話の AIマッチングは、最初の発言が見えてから（設計判断 197）';

alter policy agent_messages_select_after_proposal on public.agent_messages
  using (
    agent_messages.visible_at <= now()
    and exists (
      select 1 from public.proposals p
      where p.session_id = agent_messages.session_id
        and p.user_id = (select auth.uid())
    )
  );
comment on policy agent_messages_select_after_proposal on public.agent_messages is
  '提案が見えるようになった後、当事者のみ参照。数晩の会話は、見える時刻を過ぎた発言だけ（設計判断 197）';

alter policy agent_judgments_select_own_side on public.agent_judgments
  using (
    agent_judgments.visible_at <= now()
    and exists (
      select 1
      from public.proposals p
      join public.agent_sessions s on s.id = p.session_id
      where p.session_id = agent_judgments.session_id
        and p.user_id = (select auth.uid())
        and (
          (agent_judgments.side = 'a' and s.user_a = (select auth.uid()))
          or (agent_judgments.side = 'b' and s.user_b = (select auth.uid()))
        )
    )
  );
comment on policy agent_judgments_select_own_side on public.agent_judgments is
  '提案が見えるようになった後、自分側の判定のみ参照。数晩の会話は、会話が終わってから（AIの感想。設計判断 197）';

-- -----------------------------------------------------------------------------
-- 8. サーバーだけが読み書きする記録
--   talk_usage：晩ごとに使ったトークン（1日のトークンの上限を、発言を作った晩ごとに数えるため）
--   talk_progress_pushes：会話の途中を知らせるプッシュ通知を送った日（1人1日1通まで）
-- -----------------------------------------------------------------------------
create table private.talk_usage (
  id bigint generated always as identity primary key,
  session_id uuid not null references public.agent_sessions (id) on delete cascade,
  day smallint not null check (day between 1 and 14),
  run_date date not null,
  outcome text not null check (outcome in ('saved', 'withheld', 'skipped', 'retry', 'failed')),
  token_usage jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
comment on table private.talk_usage is
  '数晩の会話で、晩ごとに使ったトークン（saved 残した・withheld 不適切な内容が見つかり、見せずに会話を終えた・'
  'skipped 会話がもう止まっていた・retry やり直す・failed あきらめた）。'
  '1日のトークンの上限（tokens_used_on）に使う。サーバーだけが読み書きする（設計判断 197）';
create index talk_usage_session_id_idx on private.talk_usage (session_id);
create index talk_usage_run_date_idx on private.talk_usage (run_date);

create table private.talk_progress_pushes (
  user_id uuid not null references public.profiles (user_id) on delete cascade,
  day date not null,
  pushed_at timestamptz not null,
  constraint talk_progress_pushes_pkey primary key (user_id, day)
);
comment on table private.talk_progress_pushes is
  'AI どうしの会話の途中を、プッシュ通知で知らせた日（日本時間の6時で区切る。1人1日1通まで）。サーバーだけが読み書きする（設計判断 197）';

-- -----------------------------------------------------------------------------
-- 9. 中で使う関数
-- -----------------------------------------------------------------------------

-- 日本時間の、その日の p_hour 時
create function private.jst_at(p_date date, p_hour integer)
returns timestamptz
language sql
stable
set search_path = ''
as $$
  select (p_date::timestamp + make_interval(hours => p_hour)) at time zone 'Asia/Tokyo';
$$;
revoke all on function private.jst_at(date, integer) from public;

-- 発言を見せる時刻の決まり（service_settings の talk_schedule）の値。なければ既定値
create function private.talk_setting(p_key text, p_default numeric)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select (s.value -> p_key)::numeric from public.service_settings s
     where s.key = 'talk_schedule' and jsonb_typeof(s.value -> p_key) = 'number'),
    p_default
  );
$$;
revoke all on function private.talk_setting(text, numeric) from public;

-- 使ったトークンを足し合わせる（数は足し、モデルごと・種類ごとの内訳は同じ名前どうしを足す）
create function private.sum_token_usage(p_a jsonb, p_b jsonb)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_result jsonb := case when jsonb_typeof(p_a) = 'object' then p_a else '{}'::jsonb end;
  v_key text;
  v_value jsonb;
  v_current jsonb;
begin
  if p_b is null or jsonb_typeof(p_b) <> 'object' then
    return v_result;
  end if;
  for v_key, v_value in select e.key, e.value from jsonb_each(p_b) as e loop
    v_current := v_result -> v_key;
    if jsonb_typeof(v_value) = 'number' then
      v_result := jsonb_set(v_result, array[v_key], to_jsonb(
        (case when jsonb_typeof(v_current) = 'number' then v_current::numeric else 0 end) + v_value::numeric));
    elsif jsonb_typeof(v_value) = 'object' then
      v_result := jsonb_set(v_result, array[v_key], private.sum_token_usage(
        case when jsonb_typeof(v_current) = 'object' then v_current else '{}'::jsonb end, v_value));
    elsif v_current is null then
      v_result := jsonb_set(v_result, array[v_key], v_value);
    end if;
  end loop;
  return v_result;
end;
$$;
revoke all on function private.sum_token_usage(jsonb, jsonb) from public;

-- 見せてはいけない不適切な内容があるか（p_flags の category と、判定の concerns の category）。
-- 知らせるだけの種類（勧誘の前ぶれ solicitation_sign。ワーカーの NOTIFY_ONLY_CONCERNS と合わせる。設計判断 104）と、
-- 知らない種類（記録しない）は数えない
create function private.has_blocking_flags(p_flags jsonb, p_judgments jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select exists (
    select 1
    from jsonb_array_elements(case when jsonb_typeof(p_flags) = 'array' then p_flags else '[]'::jsonb end) as f
    where jsonb_typeof(f) = 'object'
      and f->>'category' = any (enum_range(null::public.conversation_flag_category)::text[])
      and f->>'category' <> 'solicitation_sign'
  ) or exists (
    select 1
    from jsonb_array_elements(case when jsonb_typeof(p_judgments) = 'array' then p_judgments else '[]'::jsonb end) as j
    cross join lateral jsonb_array_elements(
      case when jsonb_typeof(j->'concerns') = 'array' then j->'concerns' else '[]'::jsonb end
    ) as c
    where jsonb_typeof(j) = 'object'
      and jsonb_typeof(c) = 'object'
      and c->>'category' = any (enum_range(null::public.conversation_flag_category)::text[])
      and c->>'category' <> 'solicitation_sign'
  );
$$;
revoke all on function private.has_blocking_flags(jsonb, jsonb) from public;

-- その晩の確かめで見つかった不適切な内容を記録する（[{speaker, category, excerpt}]。発言した側の本人に結び付け、
-- 運営の画面「会話の不適切な内容」に出す。設計判断 101）。話す側・種類・抜き書きのないものは残さない
create function private.record_talk_flags(p_session public.agent_sessions, p_flags jsonb)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.conversation_flags (session_id, flagged_user_id, speaker, category, excerpt)
  select p_session.id,
         case when f->>'speaker' = 'a' then p_session.user_a else p_session.user_b end,
         (f->>'speaker')::public.session_side,
         (f->>'category')::public.conversation_flag_category,
         left(btrim(f->>'excerpt'), 200)
  from jsonb_array_elements(case when jsonb_typeof(p_flags) = 'array' then p_flags else '[]'::jsonb end) as f
  where jsonb_typeof(f) = 'object'
    and f->>'speaker' in ('a', 'b')
    and f->>'category' = any (enum_range(null::public.conversation_flag_category)::text[])
    and coalesce(btrim(f->>'excerpt'), '') <> '';
$$;
revoke all on function private.record_talk_flags(public.agent_sessions, jsonb) from public;

-- 数晩の会話を途中で終える（本マッチング・ブロック・利用停止や退会・作れなかった・不適切な内容が見つかった）。
--   まだ見えていない発言と AIの感想は消す（止めたあとに、続きが見えないように。本人に見せない発言（visible_at が
--   null）は、運営が確かめられるように残す）。
--   何も見えていなければ（2人ともこの AIマッチングを知らない）、提案ごと取り消す。
--   見えていれば、最後に見えた発言の時刻を会話の終わりにし、返事を待っている提案は、p_expire なら期限切れに
--   （ブロック・利用停止・退会・不適切な内容。ブロックのときの block_user と同じ）、そうでなければ会話の終わりから返事を待つ。
--   最後の晩を残し終えたあと（status = 'done'）でも、まだ見えていない発言があれば同じように止める。
--   止めたら true。前の流れの会話・止める会話がないときは false
create function private.end_talk(p_session_id uuid, p_reason text, p_expire boolean)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_session public.agent_sessions;
  v_end timestamptz;
  v_judged boolean;
begin
  select * into v_session from public.agent_sessions s where s.id = p_session_id for update;
  if not found or v_session.turns_per_day is null then
    return false;
  end if;
  if v_session.status not in ('running', 'talking') and not (
    v_session.status = 'done'
    and exists (
      select 1 from public.agent_messages m where m.session_id = p_session_id and m.visible_at > now()
    )
  ) then
    return false;
  end if;

  delete from public.agent_messages m where m.session_id = p_session_id and m.visible_at > now();
  delete from public.agent_judgments j where j.session_id = p_session_id and j.visible_at > now();
  select max(m.visible_at) into v_end from public.agent_messages m where m.session_id = p_session_id;
  v_judged := exists (select 1 from public.agent_judgments j where j.session_id = p_session_id);

  update public.agent_sessions s
  set status = 'done', ended_reason = p_reason, finished_at = now()
  where s.id = p_session_id;

  if v_end is null then
    delete from public.proposals pr where pr.session_id = p_session_id;
  else
    update public.proposals pr
    set talk_ends_at = v_end,
        compatibility = case when v_judged then pr.compatibility end,
        status = case when p_expire and pr.status = 'pending' then 'expired'::public.proposal_status
                      else pr.status end,
        expires_at = case when not p_expire and pr.status = 'pending'
                          then v_end + make_interval(hours => coalesce(v_session.proposal_ttl_hours, 72))
                          else pr.expires_at end
    where pr.session_id = p_session_id;
  end if;
  return true;
end;
$$;
revoke all on function private.end_talk(uuid, text, boolean) from public;

-- 続きの会話に使う、話す人の情報（日次バッチの候補と同じ形。1晩目と同じ人物像を使う）。
-- いま話を続けられない人（利用停止・退会・本人確認のやり直し中・未対応の通報が一定数以上・18歳未満の疑い・
-- 人物像がない）は null
create function private.talk_participant(p_user_id uuid, p_persona_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'user_id', p.user_id,
    'display_name', p.display_name,
    'gender', p.gender,
    'seeking_gender', p.seeking_gender,
    'birth_date', p.birth_date,
    'prefecture', p.prefecture,
    'plan', p.plan,
    'persona_id', ap.id,
    'persona_text', ap.persona_text,
    'hard_constraints', ap.hard_constraints,
    'style', ap.style
  )
  from public.profiles p
  join public.agent_personas ap on ap.id = p_persona_id and ap.user_id = p.user_id
  where p.user_id = p_user_id
    and p.status in ('active', 'paused')
    and p.age_verified_at is not null
    and p.reverification_requested_at is null
    and p.gender is not null
    and p.seeking_gender is not null
    and p.birth_date is not null
    and (select count(*) from public.reports r where r.reported_id = p.user_id and r.status = 'open')
        < coalesce((select (s.value #>> '{}')::int from public.service_settings s
                    where s.key = 'report_suspend_threshold'), 3)
    and not exists (
      select 1 from public.reports r
      where r.reported_id = p.user_id and r.status = 'open' and r.category = 'minor'
    );
$$;
revoke all on function private.talk_participant(uuid, uuid) from public;

-- -----------------------------------------------------------------------------
-- 10. ワーカー（service role だけ）：数晩の会話
-- -----------------------------------------------------------------------------

-- その晩の発言を残す（p_day 晩目）。ワーカーが running にした会話だけ（1晩目は queued から、2晩目からは talking から）。
--   p_messages：[{turn, speaker, content, visible_at}]（発言の順に見える時刻が進み、前の晩の発言より後）
--   p_flags：その晩の確かめで見つかった、知らせるだけの内容（勧誘の前ぶれ）[{speaker, category, excerpt}]
--     （運営に知らせる。会話は続ける。設計判断 104）
--   p_judgments：最後の晩に、2人の AI の判定（AIの感想）[{side, decision, score, reasons, concerns}]
--   知らせるだけの種類のほかの不適切な内容（p_flags と判定の concerns）がある晩は、見せずに会話を終えるので
--   withhold_talk_day を使う（ここに渡すと 22023。見せてしまわないように DB でも止める。設計判断 101）
--   1晩目：2人に提案（AIマッチング）を作る。最初の発言が見えたときから本人に見せ、いいねは likes_open_day 晩目の
--     quiet_end_hour 時から。期限は見込み（最後の晩の終わりから p_ttl_hours 時間）。会話の間にブロックされた組は作らずに終える
--   最後の晩：判定を会話の終わり（最後の発言が見える時刻）から見せ、返事の期限を会話の終わりから p_ttl_hours 時間にする
--   会話がもう止まっていた（ブロック・本マッチング・退会など）か、別の実行が先に残していたら、使ったトークンだけ数えて
--   saved = false を返す
create function public.save_talk_day(
  p_session_id uuid,
  p_day integer,
  p_messages jsonb,
  p_token_usage jsonb,
  p_ttl_hours integer,
  p_flags jsonb default '[]'::jsonb,
  p_judgments jsonb default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_session public.agent_sessions;
  v_usage jsonb := case when jsonb_typeof(p_token_usage) = 'object' then p_token_usage else '{}'::jsonb end;
  v_run_date date;
  v_final boolean;
  v_last_shown timestamptz;
  v_last_turn integer;
  v_first timestamptz;
  v_end timestamptz;
  v_expires timestamptz;
  v_compatibility numeric;
  v_distance_band public.distance_band;
begin
  if p_day is null or p_day not between 1 and 14 then
    raise exception 'day must be between 1 and 14' using errcode = '22023';
  end if;
  if p_ttl_hours is null or p_ttl_hours <= 0 then
    raise exception 'ttl must be positive' using errcode = '22023';
  end if;
  if jsonb_typeof(p_messages) is distinct from 'array' or jsonb_array_length(p_messages) = 0 then
    raise exception 'messages must be a non-empty array' using errcode = '22023';
  end if;
  if private.has_blocking_flags(p_flags, p_judgments) then
    raise exception 'conversations with blocking flags must be withheld' using errcode = '22023';
  end if;

  select * into v_session from public.agent_sessions s where s.id = p_session_id for update;
  if not found then
    raise exception 'session not found' using errcode = 'P0002';
  end if;
  v_run_date := v_session.run_date;

  if v_session.status <> 'running' or v_session.turns_per_day is null or v_session.days_done <> p_day - 1 then
    insert into private.talk_usage (session_id, day, run_date, outcome, token_usage)
    values (p_session_id, p_day, v_run_date, 'skipped', v_usage);
    update public.agent_sessions s
    set token_usage = private.sum_token_usage(s.token_usage, v_usage)
    where s.id = p_session_id;
    return jsonb_build_object('saved', false, 'status', v_session.status);
  end if;

  if p_day = 1 and exists (
    select 1 from public.blocks b
    where (b.blocker_id = v_session.user_a and b.blocked_id = v_session.user_b)
       or (b.blocker_id = v_session.user_b and b.blocked_id = v_session.user_a)
  ) then
    insert into private.talk_usage (session_id, day, run_date, outcome, token_usage)
    values (p_session_id, p_day, v_run_date, 'skipped', v_usage);
    update public.agent_sessions s
    set status = 'done', ended_reason = 'blocked', finished_at = now(),
        token_usage = private.sum_token_usage(s.token_usage, v_usage)
    where s.id = p_session_id;
    return jsonb_build_object('saved', false, 'status', 'done');
  end if;

  -- 発言の順に見える時刻が進み、前の晩の発言より後に続く
  if exists (
    select 1
    from (
      select (m->>'visible_at')::timestamptz as visible_at,
             lag((m->>'visible_at')::timestamptz) over (order by (m->>'turn')::int) as previous
      from jsonb_array_elements(p_messages) as m
    ) x
    where x.visible_at is null or x.visible_at < x.previous
  ) then
    raise exception 'visible_at must follow the turn order' using errcode = '22023';
  end if;
  select max(m.visible_at), max(m.turn) into v_last_shown, v_last_turn
  from public.agent_messages m where m.session_id = p_session_id;
  if exists (
    select 1 from jsonb_array_elements(p_messages) as m
    where (m->>'visible_at')::timestamptz < v_last_shown or (m->>'turn')::int <= v_last_turn
  ) then
    raise exception 'messages must follow the previous nights' using errcode = '22023';
  end if;

  insert into public.agent_messages (session_id, turn, speaker, content, day, visible_at)
  select p_session_id, (m->>'turn')::int, (m->>'speaker')::public.session_side, m->>'content', p_day,
         (m->>'visible_at')::timestamptz
  from jsonb_array_elements(p_messages) as m;

  -- その晩の確かめで見つかった、知らせるだけの内容（発言した側の本人に結び付ける。設計判断 101・104）
  perform private.record_talk_flags(v_session, p_flags);

  v_final := p_day >= v_session.talk_days;

  update public.agent_sessions s
  set days_done = p_day,
      last_talk_on = v_run_date,
      talk_started_on = coalesce(s.talk_started_on, v_run_date),
      token_usage = private.sum_token_usage(s.token_usage, v_usage),
      proposal_ttl_hours = p_ttl_hours,
      attempt = 0,
      error = null,
      status = case when v_final then 'done'::public.session_status else 'talking'::public.session_status end,
      ended_reason = case when v_final then 'completed' end,
      finished_at = case when v_final then now() end
  where s.id = p_session_id;

  insert into private.talk_usage (session_id, day, run_date, outcome, token_usage)
  values (p_session_id, p_day, v_run_date, 'saved', v_usage);

  -- 返事の期限の見込み：最後の晩の発言が見え終わる時刻（その翌日の quiet_start_hour 時）から p_ttl_hours 時間
  v_expires := private.jst_at(v_run_date + (v_session.talk_days - p_day) + 1,
                              private.talk_setting('quiet_start_hour', 1)::int)
               + make_interval(hours => p_ttl_hours);

  if p_day = 1 then
    select min((m->>'visible_at')::timestamptz) into v_first from jsonb_array_elements(p_messages) as m;
    -- 距離の目安（設計判断 118）：2人とも位置情報を使っているときだけ。ここで一度だけ計算して残す
    v_distance_band := public.distance_band_between(v_session.user_a, v_session.user_b);
    insert into public.proposals as pr
      (session_id, user_id, counterpart_id, expires_at, distance_band, opens_at, likes_from)
    select p_session_id, x.user_id, x.counterpart_id, v_expires, v_distance_band, v_first,
           private.jst_at(v_run_date + (private.talk_setting('likes_open_day', 2)::int - 1),
                          private.talk_setting('quiet_end_hour', 6)::int)
    from (values (v_session.user_a, v_session.user_b), (v_session.user_b, v_session.user_a))
      as x (user_id, counterpart_id)
    on conflict (session_id, user_id) do nothing;
  elsif not v_final then
    -- 晩が遅れたときは、見込みの期限を延ばす
    update public.proposals pr
    set expires_at = greatest(pr.expires_at, v_expires)
    where pr.session_id = p_session_id and pr.status = 'pending';
  end if;

  if v_final then
    select max(m.visible_at) into v_end from public.agent_messages m where m.session_id = p_session_id;
    if jsonb_typeof(p_judgments) = 'array' and jsonb_array_length(p_judgments) > 0 then
      insert into public.agent_judgments (session_id, side, decision, score, reasons, visible_at)
      select p_session_id, (j->>'side')::public.session_side, (j->>'decision')::public.judgment_decision,
             (j->>'score')::numeric, coalesce(j->'reasons', '[]'::jsonb), v_end
      from jsonb_array_elements(p_judgments) as j
      on conflict (session_id, side) do nothing;

      -- 判定の AI が見つけた不適切な内容（complete_agent_session と同じ。発言した側（判定した側の相手）に結び付ける）
      insert into public.conversation_flags (session_id, flagged_user_id, speaker, category, excerpt)
      select p_session_id,
             case when j->>'side' = 'a' then v_session.user_b else v_session.user_a end,
             (case when j->>'side' = 'a' then 'b' else 'a' end)::public.session_side,
             (c->>'category')::public.conversation_flag_category,
             left(btrim(c->>'excerpt'), 200)
      from jsonb_array_elements(p_judgments) as j
      cross join lateral jsonb_array_elements(
        case when jsonb_typeof(j->'concerns') = 'array' then j->'concerns' else '[]'::jsonb end
      ) as c
      where j->>'side' in ('a', 'b')
        and jsonb_typeof(c) = 'object'
        and c->>'category' = any (enum_range(null::public.conversation_flag_category)::text[])
        and coalesce(btrim(c->>'excerpt'), '') <> '';

      -- 相性の目安：2人の AI の判定の点数の平均
      select round(avg((j->>'score')::numeric), 3) into v_compatibility
      from jsonb_array_elements(p_judgments) as j;
    end if;

    update public.proposals pr
    set talk_ends_at = v_end,
        compatibility = v_compatibility,
        expires_at = case when pr.status = 'pending' then v_end + make_interval(hours => p_ttl_hours)
                          else pr.expires_at end
    where pr.session_id = p_session_id;
  end if;

  return jsonb_build_object('saved', true, 'status', case when v_final then 'done' else 'talking' end);
end;
$$;
comment on function public.save_talk_day(uuid, integer, jsonb, jsonb, integer, jsonb, jsonb) is
  '数晩の会話（設計判断 197）：その晩の発言を、見える時刻とともに残す。1晩目に2人の AIマッチングを作り、最後の晩に AIの感想を残す（ワーカーだけが使う）';

-- 不適切な内容（勧誘・差別・性的な内容・攻撃的な言い方・18歳未満の疑い）が見つかった晩（p_day 晩目）の発言を、
-- 本人に見せずに残し（visible_at は null。運営だけが見る）、見つかった内容を記録して、会話を終える（flagged）。
-- これまで見つかった会話から提案を作らなかったのと同じく、1晩目なら AIマッチングを作らない（2人とも知らない）。
-- 2晩目からは、見えている所までで会話を終え、返事を待っている提案を期限切れにする（理由は本人に見せない。設計判断 101）。
--   p_messages：[{turn, speaker, content}]、p_flags：見つかったもの全部 [{speaker, category, excerpt}]
--   （見せてはいけない内容が1つもないときは 22023。知らせるだけの内容なら save_talk_day を使う）
--   会話がもう止まっていたか、別の実行が先に残していたら、使ったトークンだけ数えて withheld = false を返す
create function public.withhold_talk_day(
  p_session_id uuid,
  p_day integer,
  p_messages jsonb,
  p_token_usage jsonb,
  p_flags jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_session public.agent_sessions;
  v_usage jsonb := case when jsonb_typeof(p_token_usage) = 'object' then p_token_usage else '{}'::jsonb end;
  v_last_turn integer;
begin
  if p_day is null or p_day not between 1 and 14 then
    raise exception 'day must be between 1 and 14' using errcode = '22023';
  end if;
  if jsonb_typeof(p_messages) is distinct from 'array' or jsonb_array_length(p_messages) = 0 then
    raise exception 'messages must be a non-empty array' using errcode = '22023';
  end if;
  if not private.has_blocking_flags(p_flags, null) then
    raise exception 'flags must include a blocking category' using errcode = '22023';
  end if;

  select * into v_session from public.agent_sessions s where s.id = p_session_id for update;
  if not found then
    raise exception 'session not found' using errcode = 'P0002';
  end if;

  if v_session.status <> 'running' or v_session.turns_per_day is null or v_session.days_done <> p_day - 1 then
    insert into private.talk_usage (session_id, day, run_date, outcome, token_usage)
    values (p_session_id, p_day, v_session.run_date, 'skipped', v_usage);
    update public.agent_sessions s
    set token_usage = private.sum_token_usage(s.token_usage, v_usage)
    where s.id = p_session_id;
    return jsonb_build_object('withheld', false, 'status', v_session.status);
  end if;

  select max(m.turn) into v_last_turn from public.agent_messages m where m.session_id = p_session_id;
  if exists (select 1 from jsonb_array_elements(p_messages) as m where (m->>'turn')::int <= v_last_turn) then
    raise exception 'messages must follow the previous nights' using errcode = '22023';
  end if;

  insert into public.agent_messages (session_id, turn, speaker, content, day, visible_at)
  select p_session_id, (m->>'turn')::int, (m->>'speaker')::public.session_side, m->>'content', p_day, null
  from jsonb_array_elements(p_messages) as m;
  perform private.record_talk_flags(v_session, p_flags);

  update public.agent_sessions s
  set days_done = p_day,
      last_talk_on = v_session.run_date,
      talk_started_on = coalesce(s.talk_started_on, v_session.run_date),
      token_usage = private.sum_token_usage(s.token_usage, v_usage),
      attempt = 0,
      error = null
  where s.id = p_session_id;
  insert into private.talk_usage (session_id, day, run_date, outcome, token_usage)
  values (p_session_id, p_day, v_session.run_date, 'withheld', v_usage);

  perform private.end_talk(p_session_id, 'flagged', true);
  return jsonb_build_object('withheld', true, 'status', 'done');
end;
$$;
comment on function public.withhold_talk_day(uuid, integer, jsonb, jsonb, jsonb) is
  '数晩の会話（設計判断 197）：不適切な内容が見つかった晩の発言を本人に見せずに残し、会話を終える（設計判断 101。ワーカーだけが使う）';

-- その晩の発言を作れなかった会話を戻す。1晩目（まだ何も残していない）は queued（やり直す）か failed（あきらめる。
-- これまでどおり、本人には知らせない）。2晩目からは talking（次の実行でやり直す）か、見えている所までで会話を終える。
-- p_attempt を渡すと、試した回数をその値に戻す（Claude API が使えなかったときは数えない）。戻した後の状態を返す
create function public.release_talk(
  p_session_id uuid,
  p_error text,
  p_token_usage jsonb default '{}'::jsonb,
  p_give_up boolean default false,
  p_attempt integer default null
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_session public.agent_sessions;
  v_usage jsonb := case when jsonb_typeof(p_token_usage) = 'object' then p_token_usage else '{}'::jsonb end;
begin
  select * into v_session from public.agent_sessions s where s.id = p_session_id for update;
  if not found then
    raise exception 'session not found' using errcode = 'P0002';
  end if;

  insert into private.talk_usage (session_id, day, run_date, outcome, token_usage)
  values (p_session_id, least(v_session.days_done + 1, 14), v_session.run_date,
          case when p_give_up then 'failed' else 'retry' end, v_usage);

  if v_session.status <> 'running' then
    update public.agent_sessions s
    set token_usage = private.sum_token_usage(s.token_usage, v_usage)
    where s.id = p_session_id;
    return v_session.status::text;
  end if;

  update public.agent_sessions s
  set token_usage = private.sum_token_usage(s.token_usage, v_usage),
      error = left(coalesce(p_error, ''), 500),
      attempt = coalesce(p_attempt, s.attempt),
      status = case
        when s.days_done = 0 and p_give_up then 'failed'::public.session_status
        when s.days_done = 0 then 'queued'::public.session_status
        when p_give_up then s.status
        else 'talking'::public.session_status
      end,
      finished_at = case when s.days_done = 0 and p_give_up then now() else s.finished_at end
  where s.id = p_session_id;

  if v_session.days_done > 0 and p_give_up then
    perform private.end_talk(p_session_id, 'failed', false);
  end if;
  return (select s.status::text from public.agent_sessions s where s.id = p_session_id);
end;
$$;
comment on function public.release_talk(uuid, text, jsonb, boolean, integer) is
  '数晩の会話（設計判断 197）：その晩の発言を作れなかった会話を、やり直すか、あきらめる（ワーカーだけが使う）';

-- 続きを話せなくなった会話を終える（ワーカーが、話す人がいま話を続けられないと分かったとき：unavailable、
-- 作れないとあきらめたとき：failed）。unavailable は返事を待っている提案を期限切れにする
create function public.end_talk(p_session_id uuid, p_reason text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_reason is null or p_reason not in ('unavailable', 'failed') then
    raise exception 'reason must be unavailable or failed' using errcode = '22023';
  end if;
  return private.end_talk(p_session_id, p_reason, p_reason = 'unavailable');
end;
$$;
comment on function public.end_talk(uuid, text) is
  '数晩の会話（設計判断 197）：続きを話せなくなった会話を、見えている所までで終える（ワーカーだけが使う）';

-- 前回のバッチが途中で止まり running のまま残った会話を戻す（前の版はワーカーが直接書き換えていた）。
-- 1晩目（まだ何も残していない会話。前の流れの会話を含む）はこれまでどおり queued か failed。
-- 2晩目からは talking（次の実行で続ける）か、見えている所までで会話を終える。戻した数を返す
create function public.reset_stale_sessions(p_started_before timestamptz, p_max_attempts integer)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer := 0;
  v_rows integer;
  r record;
begin
  update public.agent_sessions s
  set status = 'failed', error = 'stale', finished_at = now()
  where s.status = 'running' and s.started_at < p_started_before and s.days_done = 0
    and s.attempt >= p_max_attempts;
  get diagnostics v_rows = row_count;
  v_count := v_count + v_rows;

  update public.agent_sessions s
  set status = 'queued', error = 'stale'
  where s.status = 'running' and s.started_at < p_started_before and s.days_done = 0;
  get diagnostics v_rows = row_count;
  v_count := v_count + v_rows;

  for r in
    select s.id, s.attempt from public.agent_sessions s
    where s.status = 'running' and s.started_at < p_started_before and s.days_done > 0
    for update
  loop
    update public.agent_sessions s set error = 'stale' where s.id = r.id;
    if r.attempt >= p_max_attempts then
      perform private.end_talk(r.id, 'failed', false);
    else
      update public.agent_sessions s set status = 'talking' where s.id = r.id;
    end if;
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;
comment on function public.reset_stale_sessions(timestamptz, integer) is
  '途中で止まり running のまま残った会話を戻す。数晩の会話の途中は talking に戻すか終える（設計判断 197。ワーカーだけが使う）';

-- 今夜、続きを話す会話（前の晩までに発言を残した、途中の会話。古い順）。
-- a・b は話す人の情報（日次バッチの候補と同じ形。1晩目と同じ人物像）。いま話を続けられない人は null
-- （ワーカーが end_talk(unavailable) で会話を終える）
create function public.list_talks_to_continue(p_run_date date, p_limit integer default 2000)
returns table (
  session_id uuid,
  user_a uuid,
  user_b uuid,
  attempt integer,
  days_done smallint,
  talk_days smallint,
  turns_per_day smallint,
  last_talk_on date,
  a jsonb,
  b jsonb
)
language sql
stable
security definer
set search_path = ''
as $$
  select s.id, s.user_a, s.user_b, s.attempt, s.days_done, s.talk_days, s.turns_per_day, s.last_talk_on,
         private.talk_participant(s.user_a, s.persona_a_id),
         private.talk_participant(s.user_b, s.persona_b_id)
  from public.agent_sessions s
  where s.status = 'talking' and s.last_talk_on < p_run_date
  order by s.last_talk_on, s.created_at, s.id
  limit greatest(coalesce(p_limit, 2000), 0);
$$;
comment on function public.list_talks_to_continue(date, integer) is
  '数晩の会話（設計判断 197）：今夜、続きを話す会話と話す人（ワーカーだけが使う）';

-- -----------------------------------------------------------------------------
-- 11. 10分ごとのジョブ（service role だけ）：AIマッチングの始まりと、AI どうしの会話の終わりを知らせる
--   start：最初の発言が見えたとき（返事を待っている提案）。end：最後の発言が見えたとき（返事を待っているか、
--   いいねしてお相手の返事を待っている提案。本マッチングになったものと、ブロック・利用停止や退会・不適切な内容で
--   止めた会話は除く）。メールとプッシュ通知
--   知らせる時刻を先に記録する（知らせない提案も記録して、次から取り出さない）。知らせるのは、利用中（お休み中を
--   含む）で、お互いにブロックしておらず、メールかプッシュ通知をオンにした人だけ
-- -----------------------------------------------------------------------------
create function public.claim_talk_notifications(
  p_limit integer default 200,
  p_include_push boolean default false
)
returns table (
  kind text,
  proposal_id uuid,
  recipient_id uuid,
  email text,
  recipient_name text,
  counterpart_name text,
  likes_from timestamptz,
  expires_at timestamptz,
  notified_at timestamptz,
  email_enabled boolean,
  push_tokens text[]
)
language sql
security definer
set search_path = ''
as $$
  with due as (
    select d.id, bool_or(d.is_start) as is_start, bool_or(not d.is_start) as is_end
    from (
      (select pr.id, true as is_start
       from public.proposals pr
       where pr.opened_notified_at is null and pr.opens_at is not null and pr.opens_at <= now()
       order by pr.opens_at
       limit greatest(coalesce(p_limit, 200), 0))
      union all
      (select pr.id, false
       from public.proposals pr
       where pr.ended_notified_at is null and pr.talk_ends_at is not null and pr.talk_ends_at <= now()
       order by pr.talk_ends_at
       limit greatest(coalesce(p_limit, 200), 0))
    ) d
    group by d.id
  ),
  -- 行を書き換える直前に条件をもう一度確かめる（先に動いた方が記録していたら、こちらは知らせない）
  marked as (
    update public.proposals pr
    set opened_notified_at = case when du.is_start and pr.opened_notified_at is null then now()
                                  else pr.opened_notified_at end,
        ended_notified_at = case when du.is_end and pr.ended_notified_at is null then now()
                                 else pr.ended_notified_at end
    from due du
    where pr.id = du.id
    returning pr.id, pr.session_id, pr.user_id, pr.counterpart_id, pr.status, pr.likes_from, pr.expires_at,
              pr.talk_ends_at,
              du.is_start and pr.opened_notified_at = now() as start_marked,
              du.is_end and pr.ended_notified_at = now() as end_marked
  ),
  -- 会話がもう終わっていたら（すぐ止まった・ジョブが止まっていた）、始まりは知らせず終わりだけを知らせる
  claimed as (
    select 'start'::text as kind, mk.id, mk.user_id, mk.counterpart_id, mk.likes_from, mk.expires_at
    from marked mk
    where mk.start_marked and mk.status = 'pending' and coalesce(mk.talk_ends_at > now(), true)
    union all
    select 'end'::text, mk.id, mk.user_id, mk.counterpart_id, mk.likes_from, mk.expires_at
    from marked mk
    where mk.end_marked
      and mk.status in ('pending', 'accepted')
      and not exists (select 1 from public.matches m where m.session_id = mk.session_id)
      -- ブロック・利用停止や退会・不適切な内容で止めた会話は、本マッチングにならないので終わりを知らせない
      -- （いいねして待っている人にも。ブロックなどが分からないように）
      and not exists (
        select 1 from public.agent_sessions s
        where s.id = mk.session_id and s.ended_reason in ('blocked', 'unavailable', 'flagged')
      )
  )
  select c.kind, c.id, c.user_id, u.email::text, rp.display_name, cp.display_name, c.likes_from, c.expires_at,
         now(),
         rp.email_notifications,
         case when p_include_push and rp.push_notifications then
           coalesce((select array_agg(t.token order by t.last_seen_at desc)
                     from public.push_tokens t
                     where t.user_id = c.user_id), '{}'::text[])
         else '{}'::text[] end
  from claimed c
  join public.profiles rp on rp.user_id = c.user_id
  join public.profiles cp on cp.user_id = c.counterpart_id
  left join auth.users u on u.id = c.user_id
  where rp.status in ('active', 'paused')
    and not exists (
      select 1 from public.blocks b
      where (b.blocker_id = c.user_id and b.blocked_id = c.counterpart_id)
         or (b.blocker_id = c.counterpart_id and b.blocked_id = c.user_id)
    )
    and ((rp.email_notifications and u.email is not null)
         or (p_include_push and rp.push_notifications
             and exists (select 1 from public.push_tokens t where t.user_id = c.user_id)));
$$;
comment on function public.claim_talk_notifications(integer, boolean) is
  'AIマッチングの始まり（start）と AI どうしの会話の終わり（end）を知らせる相手を取り出し、知らせた時刻を記録する（10分ごとのジョブだけが使う。設計判断 197）';

-- 届けられなかった知らせの記録を戻す（次の実行でもう一度知らせる）
create function public.release_talk_notification(p_proposal_id uuid, p_kind text, p_notified_at timestamptz)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.proposals pr
  set opened_notified_at = case when p_kind = 'start' and pr.opened_notified_at = p_notified_at then null
                                else pr.opened_notified_at end,
      ended_notified_at = case when p_kind = 'end' and pr.ended_notified_at = p_notified_at then null
                               else pr.ended_notified_at end
  where pr.id = p_proposal_id;
$$;
comment on function public.release_talk_notification(uuid, text, timestamptz) is
  'AIマッチングの始まり・会話の終わりの知らせを届けられなかったとき、知らせた記録を戻す（10分ごとのジョブだけが使う。設計判断 197）';

-- 会話の途中のプッシュ通知（1人1日1通まで）：その日（日本時間の6時で区切る）の19時より後に、途中の会話で
-- 新しい発言が見えた人に1通。同じ会話で知らせが重ならないよう、その日に始まった会話（始まりの知らせ start がある）と、
-- 最後の晩の会話・終わった会話（talk_ends_at がある。終わりの知らせ end がある）は除く。
-- 送る人を記録して返す（proposal_id と counterpart_name は、いちばん新しく発言が見えた会話。talks はその日の会話の数）
create function public.claim_talk_progress_pushes(p_limit integer default 200)
returns table (
  recipient_id uuid,
  day date,
  proposal_id uuid,
  counterpart_name text,
  talks integer,
  pushed_at timestamptz,
  push_tokens text[]
)
language sql
security definer
set search_path = ''
as $$
  delete from private.talk_progress_pushes tp where tp.day < (now() at time zone 'Asia/Tokyo')::date - 7;

  with win as (
    select w.day,
           private.jst_at(w.day, private.talk_setting('quiet_end_hour', 6)::int) as day_starts_at,
           private.jst_at(w.day, private.talk_setting('evening_start_hour', 19)::int) as starts_at
    from (
      select ((now() at time zone 'Asia/Tokyo')
              - make_interval(hours => private.talk_setting('quiet_end_hour', 6)::int))::date as day
    ) w
  ),
  talking as (
    select pr.user_id, pr.id, pr.counterpart_id, max(m.visible_at) as last_at
    from win
    cross join public.proposals pr
    join public.agent_messages m on m.session_id = pr.session_id
    where pr.opens_at is not null
      and pr.opens_at < win.day_starts_at
      and pr.status in ('pending', 'accepted')
      and pr.talk_ends_at is null
      and m.visible_at >= win.starts_at
      and m.visible_at <= now()
      and not exists (select 1 from public.matches mt where mt.session_id = pr.session_id)
    group by pr.user_id, pr.id, pr.counterpart_id
  ),
  due as (
    select t.user_id,
           (array_agg(t.id order by t.last_at desc))[1] as proposal_id,
           (array_agg(t.counterpart_id order by t.last_at desc))[1] as counterpart_id,
           count(*)::int as talks
    from talking t
    join public.profiles p on p.user_id = t.user_id
    where p.push_notifications
      and p.status in ('active', 'paused')
      and exists (select 1 from public.push_tokens tk where tk.user_id = t.user_id)
      and not exists (
        select 1 from private.talk_progress_pushes tp
        where tp.user_id = t.user_id and tp.day = (select win.day from win)
      )
    group by t.user_id
    limit greatest(coalesce(p_limit, 200), 0)
  ),
  pushed as (
    insert into private.talk_progress_pushes as tp (user_id, day, pushed_at)
    select d.user_id, (select win.day from win), now() from due d
    on conflict on constraint talk_progress_pushes_pkey do nothing
    returning tp.user_id, tp.day
  )
  select d.user_id, ps.day, d.proposal_id, cp.display_name, d.talks, now(),
         coalesce((select array_agg(tk.token order by tk.last_seen_at desc)
                   from public.push_tokens tk
                   where tk.user_id = d.user_id), '{}'::text[])
  from due d
  join pushed ps on ps.user_id = d.user_id
  join public.profiles cp on cp.user_id = d.counterpart_id;
$$;
comment on function public.claim_talk_progress_pushes(integer) is
  'AI どうしの会話の途中を、1人1日1通までプッシュ通知で知らせる相手を取り出し、送った日を記録する（10分ごとのジョブだけが使う。設計判断 197）';

-- 届けられなかったプッシュ通知の記録を戻す（次の実行でもう一度知らせる）
create function public.release_talk_progress_push(p_user_id uuid, p_day date, p_pushed_at timestamptz)
returns void
language sql
security definer
set search_path = ''
as $$
  delete from private.talk_progress_pushes tp
  where tp.user_id = p_user_id and tp.day = p_day and tp.pushed_at = p_pushed_at;
$$;
comment on function public.release_talk_progress_push(uuid, date, timestamptz) is
  '会話の途中のプッシュ通知を届けられなかったとき、送った記録を戻す（10分ごとのジョブだけが使う。設計判断 197）';

revoke all on function public.save_talk_day(uuid, integer, jsonb, jsonb, integer, jsonb, jsonb)
  from public, anon, authenticated;
revoke all on function public.withhold_talk_day(uuid, integer, jsonb, jsonb, jsonb) from public, anon, authenticated;
revoke all on function public.release_talk(uuid, text, jsonb, boolean, integer) from public, anon, authenticated;
revoke all on function public.end_talk(uuid, text) from public, anon, authenticated;
revoke all on function public.reset_stale_sessions(timestamptz, integer) from public, anon, authenticated;
revoke all on function public.list_talks_to_continue(date, integer) from public, anon, authenticated;
revoke all on function public.claim_talk_notifications(integer, boolean) from public, anon, authenticated;
revoke all on function public.release_talk_notification(uuid, text, timestamptz) from public, anon, authenticated;
revoke all on function public.claim_talk_progress_pushes(integer) from public, anon, authenticated;
revoke all on function public.release_talk_progress_push(uuid, date, timestamptz) from public, anon, authenticated;
grant execute on function public.save_talk_day(uuid, integer, jsonb, jsonb, integer, jsonb, jsonb) to service_role;
grant execute on function public.withhold_talk_day(uuid, integer, jsonb, jsonb, jsonb) to service_role;
grant execute on function public.release_talk(uuid, text, jsonb, boolean, integer) to service_role;
grant execute on function public.end_talk(uuid, text) to service_role;
grant execute on function public.reset_stale_sessions(timestamptz, integer) to service_role;
grant execute on function public.list_talks_to_continue(date, integer) to service_role;
grant execute on function public.claim_talk_notifications(integer, boolean) to service_role;
grant execute on function public.release_talk_notification(uuid, text, timestamptz) to service_role;
grant execute on function public.claim_talk_progress_pushes(integer) to service_role;
grant execute on function public.release_talk_progress_push(uuid, date, timestamptz) to service_role;

-- -----------------------------------------------------------------------------
-- 12. 返事（前の版は 20261123140000_matching.sql）
--   まだ見えていない AIマッチングはないものとして扱う（P0002）。いいねは likes_from から
--   （それより前は 55000、hint = likes_not_open。見送りはいつでも）。数晩の会話の途中は、期限の見込みを過ぎていても
--   受け付ける。2人ともいいねしたら本マッチングにして、AI どうしの会話を止める（まだ見えていない発言は消す）
-- -----------------------------------------------------------------------------
create or replace function public.respond_to_proposal(
  p_proposal_id uuid,
  p_user_id uuid,
  p_accept boolean,
  p_likeness_rating smallint
)
returns table (status public.proposal_status, match_id uuid, counterpart_id uuid)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_session_id uuid;
  v_proposal public.proposals;
  v_other public.proposals;
  v_session public.agent_sessions;
  v_match_id uuid;
begin
  if p_likeness_rating is null or p_likeness_rating not between 1 and 5 then
    raise exception 'likeness rating must be between 1 and 5' using errcode = '22023';
  end if;

  -- 会話の行を先に押さえる（その晩の発言を残す処理・会話を止める処理と同じ順にして、行の待ち合いで止まらないように）
  select pr.session_id into v_session_id
  from public.proposals pr
  where pr.id = p_proposal_id and pr.user_id = p_user_id;
  if not found then
    raise exception 'proposal not found' using errcode = 'P0002';
  end if;
  select * into v_session from public.agent_sessions s where s.id = v_session_id for update;

  select * into v_proposal from public.proposals pr
  where pr.id = p_proposal_id and pr.user_id = p_user_id
  for update;
  if not found or v_proposal.opens_at > now() then
    raise exception 'proposal not found' using errcode = 'P0002';
  end if;
  if v_proposal.status <> 'pending' then
    raise exception 'proposal already answered' using errcode = '55000';
  end if;
  -- 期限切れは例外にせず expired を返す（例外にすると status の更新まで取り消されるため）
  if v_proposal.expires_at < now() and v_session.status not in ('running', 'talking') then
    update public.proposals set status = 'expired' where id = p_proposal_id;
    return query select 'expired'::public.proposal_status, null::uuid, v_proposal.counterpart_id;
    return;
  end if;
  if p_accept and v_proposal.likes_from > now() then
    raise exception 'likes are not open yet' using errcode = '55000', hint = 'likes_not_open';
  end if;

  update public.proposals
  set status = case when p_accept then 'accepted'::public.proposal_status
                    else 'declined'::public.proposal_status end,
      likeness_rating = p_likeness_rating,
      responded_at = now()
  where id = p_proposal_id;

  if p_accept then
    select * into v_other from public.proposals pr
    where pr.session_id = v_proposal.session_id and pr.user_id = v_proposal.counterpart_id
    for update;
    if found and v_other.status = 'accepted'
       and not exists (
         select 1 from public.blocks b
         where (b.blocker_id = p_user_id and b.blocked_id = v_proposal.counterpart_id)
            or (b.blocker_id = v_proposal.counterpart_id and b.blocked_id = p_user_id)
       ) then
      insert into public.matches (user_a, user_b, session_id)
      values (v_session.user_a, v_session.user_b, v_session.id)
      on conflict (session_id) do nothing
      returning id into v_match_id;
      if v_match_id is null then
        select m.id into v_match_id from public.matches m where m.session_id = v_session.id;
      end if;
      perform private.end_talk(v_session.id, 'matched', false);
    end if;
  end if;

  return query
    select pr.status, v_match_id, pr.counterpart_id from public.proposals pr where pr.id = p_proposal_id;
end;
$$;

-- -----------------------------------------------------------------------------
-- 13. 本人が読むもの（前の版は 20261126100000_location.sql ほか）：まだ見えていないものを出さない
-- -----------------------------------------------------------------------------

-- 自分宛ての提案の一覧（前の版は 20261126100000_location.sql）。最初の発言が見えたものだけ。
-- 届いた時刻（created_at）は、見え始めた時刻。判定の理由（AIの感想）と相性の目安は、会話が終わってから。
-- 後ろに、いいねを受け付け始める時刻・会話が終わった時刻（終わってから）・何晩目まで見えたか・何晩話すか・
-- 会話の状態（legacy 前の流れ・talking 会話の途中・ended 会話が終わった）を足した
drop function public.list_my_proposals();
create function public.list_my_proposals()
returns table (
  proposal_id uuid,
  counterpart_id uuid,
  counterpart_name text,
  counterpart_age integer,
  counterpart_prefecture text,
  status public.proposal_status,
  expires_at timestamptz,
  created_at timestamptz,
  match_id uuid,
  match_status public.match_status,
  my_reasons jsonb,
  counterpart_interests text[],
  compatibility numeric,
  distance_band public.distance_band,
  likes_from timestamptz,
  talk_ends_at timestamptz,
  talk_day integer,
  talk_days integer,
  talk_status text
)
language sql
stable
security definer
set search_path = ''
as $$
  select p.id,
         p.counterpart_id,
         cp.display_name,
         case when cp.birth_date is null then null
              else extract(year from age((now() at time zone 'Asia/Tokyo')::date, cp.birth_date))::int end,
         cp.prefecture,
         p.status,
         p.expires_at,
         coalesce(p.opens_at, p.created_at),
         (select m.id from public.matches m where m.session_id = p.session_id),
         (select m.status from public.matches m where m.session_id = p.session_id),
         (select j.reasons from public.agent_judgments j
          where j.session_id = p.session_id
            and j.side = case when s.user_a = p.user_id then 'a'::public.session_side else 'b'::public.session_side end
            and j.visible_at <= now()),
         public.persona_interests(
           case when s.user_a = p.counterpart_id then s.persona_a_id else s.persona_b_id end,
           p.counterpart_id),
         case when p.opens_at is null or p.talk_ends_at <= now() then p.compatibility end,
         p.distance_band,
         p.likes_from,
         case when p.talk_ends_at <= now() then p.talk_ends_at end,
         case when p.opens_at is not null then
           (select max(m.day)::int from public.agent_messages m
            where m.session_id = p.session_id and m.visible_at <= now())
         end,
         case when p.opens_at is not null then s.talk_days::int end,
         case when p.opens_at is null then 'legacy'
              when p.talk_ends_at <= now() then 'ended'
              else 'talking' end
  from public.proposals p
  join public.agent_sessions s on s.id = p.session_id
  join public.profiles cp on cp.user_id = p.counterpart_id
  where p.user_id = (select auth.uid())
    and (p.opens_at is null or p.opens_at <= now())
    -- 自分がブロックした相手は一覧に出さない
    and not exists (
      select 1 from public.blocks b
      where b.blocker_id = (select auth.uid()) and b.blocked_id = p.counterpart_id
    )
  order by coalesce(p.opens_at, p.created_at) desc
  limit 50;
$$;
comment on function public.list_my_proposals() is
  '自分宛ての提案（AIマッチング）の一覧（新しい順に50件）。数晩の会話は、最初の発言が見えてから出し、AIの感想と相性の目安は会話が終わってから（設計判断 197）';
revoke all on function public.list_my_proposals() from public, anon;
grant execute on function public.list_my_proposals() to authenticated, service_role;

-- 自分宛ての提案の相手（前の版は 20261123160000_matching_ui.sql）：最初の発言が見えた提案だけ。
-- 後ろに、何晩話すか（talk_days。前の流れは null）を足した（本人は会話の行の talk_days を読めないため）
drop function public.get_proposal_counterpart(uuid);
create function public.get_proposal_counterpart(p_proposal_id uuid)
returns table (
  counterpart_id uuid,
  display_name text,
  age integer,
  prefecture text,
  persona_text text,
  my_side public.session_side,
  interests text[],
  talk_days integer
)
language sql
stable
security definer
set search_path = ''
as $$
  select p.counterpart_id,
         cp.display_name,
         case when cp.birth_date is null then null
              else extract(year from age((now() at time zone 'Asia/Tokyo')::date, cp.birth_date))::int end,
         cp.prefecture,
         coalesce(
           (select ap.persona_text from public.agent_personas ap
            where ap.id = case when s.user_a = p.counterpart_id then s.persona_a_id else s.persona_b_id end),
           (select ap.persona_text from public.agent_personas ap
            where ap.user_id = p.counterpart_id and ap.is_active)
         ),
         case when s.user_a = p.user_id then 'a'::public.session_side else 'b'::public.session_side end,
         public.persona_interests(
           case when s.user_a = p.counterpart_id then s.persona_a_id else s.persona_b_id end,
           p.counterpart_id),
         case when p.opens_at is not null then s.talk_days::int end
  from public.proposals p
  join public.agent_sessions s on s.id = p.session_id
  join public.profiles cp on cp.user_id = p.counterpart_id
  where p.id = p_proposal_id
    and p.user_id = (select auth.uid())
    and (p.opens_at is null or p.opens_at <= now());
$$;
comment on function public.get_proposal_counterpart(uuid) is
  '自分宛ての提案の相手（名前・年齢・住まい・紹介文・趣味）と、自分の側・何晩話すか。数晩の会話は、最初の発言が見えてから（設計判断 197）';
revoke all on function public.get_proposal_counterpart(uuid) from public, anon;
grant execute on function public.get_proposal_counterpart(uuid) to authenticated, service_role;

-- 自分が選んだお相手（前の版は 20261126110000_discover.sql）。数晩の会話は、自分宛ての AIマッチングが
-- 見えてから talked（話している・話した）にし、提案へのリンク（proposal_id）を返す。見えるまでは scheduled
create or replace function public.list_my_picks()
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
           when mine.id is not null or s.status = 'done' then 'talked'
           else 'scheduled'
         end,
         k.created_at,
         mine.id
  from public.picks k
  join public.profiles t on t.user_id = k.target_id
  left join public.agent_sessions s on s.id = k.session_id
  left join lateral (
    select pr.id from public.proposals pr
    where pr.session_id = k.session_id and pr.user_id = k.picker_id
      and (pr.opens_at is null or pr.opens_at <= now())
  ) mine on true
  where k.picker_id = (select auth.uid())
    and t.status <> 'deleted'
    and not exists (
      select 1 from public.blocks b where b.blocker_id = k.picker_id and b.blocked_id = k.target_id
    )
  order by k.created_at desc
  limit 50;
$$;

-- ホームの「AIが話したお相手」の数（前の版は 20261126150000_conversation_count.sql）。
-- 数晩の会話は、自分宛ての AIマッチングが見えたもの（話している途中を含む）を数える。
-- 前の流れの会話は、これまでどおり話し終えたもの（さがすで選ばれて話した会話は、AIマッチングになったものだけ）
create or replace function public.my_conversation_count()
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select count(*)::int
  from public.agent_sessions s
  where (select auth.uid()) in (s.user_a, s.user_b)
    and (
      exists (
        select 1 from public.proposals pr
        where pr.session_id = s.id
          and pr.user_id = (select auth.uid())
          and pr.opens_at is not null
          and pr.opens_at <= now()
      )
      or (
        s.turns_per_day is null
        and s.status = 'done'
        and not exists (
          select 1 from public.picks pk
          where pk.session_id = s.id
            and pk.target_id = (select auth.uid())
            and not exists (
              select 1 from public.proposals pr
              where pr.session_id = s.id and pr.user_id = (select auth.uid())
            )
        )
      )
    );
$$;
comment on function public.my_conversation_count() is
  '本人の AI が話したお相手の数（ホームに出す）。数晩の会話は AIマッチングが見えたもの（話している途中を含む。設計判断 197）、前の流れは話し終えたもの（さがすで選ばれて話した会話は AIマッチングになったものだけ。設計判断 126）';

-- AIとの会話（前の版は 20261204170000_ai_chats.sql）：まだ見えていない AIマッチングでは話せない
create or replace function private.ai_chat_open_for(p_proposal public.proposals)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_proposal.status = 'pending'
    and p_proposal.expires_at > now()
    and (p_proposal.opens_at is null or p_proposal.opens_at <= now())
    and exists (
      select 1 from public.profiles t
      where t.user_id = p_proposal.user_id
        and t.status in ('active', 'paused')
        and t.age_verified_at is not null
        and t.reverification_requested_at is null
    )
    and exists (
      select 1 from public.profiles o
      where o.user_id = p_proposal.counterpart_id
        and o.status = 'active'
        and o.ai_chat_open
        and o.age_verified_at is not null
        and o.reverification_requested_at is null
    )
    and exists (
      select 1 from public.agent_personas ap
      where ap.user_id = p_proposal.counterpart_id and ap.is_active
    )
    and not exists (
      select 1 from public.blocks b
      where (b.blocker_id = p_proposal.user_id and b.blocked_id = p_proposal.counterpart_id)
         or (b.blocker_id = p_proposal.counterpart_id and b.blocked_id = p_proposal.user_id)
    );
$$;
revoke all on function private.ai_chat_open_for(public.proposals) from public;

-- AIとの会話の返事を作るのに使うもの（前の版は 20261204170000_ai_chats.sql）：AI どうしの会話は、
-- 見える時刻を過ぎた発言だけを渡す（話す人がまだ読めない発言を、AI が先に話さないように）
create or replace function public.ai_chat_context(p_turn_id bigint)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_turn public.ai_chat_turns;
  v_chat public.ai_chats;
  v_proposal public.proposals;
  v_session public.agent_sessions;
  v_owner public.profiles;
  v_persona public.agent_personas;
begin
  select * into v_turn from public.ai_chat_turns where id = p_turn_id;
  if not found then
    raise exception 'turn not found' using errcode = 'P0002';
  end if;
  select * into v_chat from public.ai_chats where id = v_turn.chat_id;
  select * into v_proposal from public.proposals where id = v_chat.proposal_id;
  select * into v_session from public.agent_sessions where id = v_chat.session_id;
  select * into v_owner from public.profiles where user_id = v_chat.owner_id;
  select * into v_persona from public.agent_personas where user_id = v_chat.owner_id and is_active;

  return jsonb_build_object(
    'turn_id', v_turn.id,
    'chat_id', v_chat.id,
    'question', v_turn.question,
    'answered', v_turn.answer is not null,
    'available', private.ai_chat_enabled() and private.ai_chat_open_for(v_proposal)
      and v_persona.id is not null,
    'owner_id', v_chat.owner_id,
    'owner_name', coalesce(v_owner.display_name, ''),
    'owner_birth_date', v_owner.birth_date,
    'owner_prefecture', v_owner.prefecture,
    'persona', case when v_persona.id is null then null else jsonb_build_object(
      'persona_text', v_persona.persona_text,
      'hard_constraints', v_persona.hard_constraints,
      'style', v_persona.style
    ) end,
    'talker_name', coalesce((select p.display_name from public.profiles p where p.user_id = v_chat.talker_id), ''),
    'owner_side', case when v_session.user_a = v_chat.owner_id then 'a' else 'b' end,
    'ai_messages', coalesce((
      select jsonb_agg(jsonb_build_object('turn', m.turn, 'speaker', m.speaker, 'content', m.content)
                       order by m.turn)
      from public.agent_messages m
      where m.session_id = v_chat.session_id
        and m.visible_at <= now()
    ), '[]'::jsonb),
    'history', coalesce((
      select jsonb_agg(jsonb_build_object('question', h.question, 'answer', h.answer) order by h.id)
      from (
        select t.id, t.question, t.answer
        from public.ai_chat_turns t
        where t.chat_id = v_chat.id and t.answer is not null and t.id < v_turn.id
        order by t.id desc
        limit 20
      ) h
    ), '[]'::jsonb)
  );
end;
$$;

-- -----------------------------------------------------------------------------
-- 14. 日次バッチ（service role だけ）
-- -----------------------------------------------------------------------------

-- 期限切れの提案を expired にする（前の版は 20261123140000_matching.sql）。数晩の会話の途中の提案は、
-- 期限の見込みを過ぎていても期限切れにしない（会話が終わってから返事を待つ）
create or replace function public.expire_proposals()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  update public.proposals pr set status = 'expired'
  where pr.status = 'pending'
    and pr.expires_at < now()
    and not exists (
      select 1 from public.agent_sessions s
      where s.id = pr.session_id and s.status in ('running', 'talking')
    );
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- その日に使ったトークン数（前の版は 20261123140000_matching.sql）。数晩の会話は、発言を作った晩ごとに数える
-- （private.talk_usage）。前の流れの会話は、これまでどおり会話の run_date で数える
create or replace function public.tokens_used_on(p_run_date date)
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
           select sum((s.token_usage->>'total_tokens')::bigint)
           from public.agent_sessions s
           where s.run_date = p_run_date and s.turns_per_day is null
         ), 0)
       + coalesce((
           select sum((u.token_usage->>'total_tokens')::bigint)
           from private.talk_usage u
           where u.run_date = p_run_date
         ), 0);
$$;

-- 架空の利用者に届いた、返事待ちの AIマッチング（前の版は 20261128100000_test_matching.sql）。
-- 数晩の会話は、見えてから、いいねを受け付け始めた後に返事をする
create or replace function public.list_test_agent_pending_proposals()
returns table (proposal_id uuid, user_id uuid)
language sql
stable
security definer
set search_path = ''
as $$
  select pr.id, pr.user_id
  from public.proposals pr
  join public.review_accounts ra on ra.user_id = pr.user_id and ra.role = 'counterpart'
  where pr.status = 'pending'
    and pr.expires_at > now()
    and (pr.opens_at is null or pr.opens_at <= now())
    and (pr.likes_from is null or pr.likes_from <= now());
$$;
comment on function public.list_test_agent_pending_proposals() is
  '架空の利用者に届いた、返事待ちの AIマッチング（毎晩の処理が自動で返事をする。数晩の会話は、いいねを受け付け始めてから。設計判断 141・197）';

-- 日次バッチの対象者（前の版は 20261126130000_matching_limits.sql）：最後の列に、毎晩の自動のAIマッチングを
-- 受けるか（auto_matching）を足す。止めた人もさがすの組み合わせには使うので、ここでは外さない（ワーカーが外す）
drop function public.list_matching_candidates();
create function public.list_matching_candidates()
returns table (
  user_id uuid,
  display_name text,
  gender public.gender,
  seeking_gender public.gender,
  birth_date date,
  prefecture text,
  plan text,
  persona_id uuid,
  persona_text text,
  hard_constraints jsonb,
  style jsonb,
  cell_lat integer,
  cell_lng integer,
  max_distance_km smallint,
  pending_proposals integer,
  auto_matching boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  with areas as (
    select jsonb_array_elements_text(value) as code
    from public.service_settings where key = 'service_area_prefectures'
  ),
  threshold as (
    select coalesce((select (value #>> '{}')::int from public.service_settings
                     where key = 'report_suspend_threshold'), 3) as n
  ),
  reported as (
    select reported_id,
           count(*) as open_reports,
           count(*) filter (where category = 'minor') as open_minor_reports
    from public.reports where status = 'open' group by reported_id
  ),
  awaiting as (
    select pr.user_id, count(*)::int as n
    from public.proposals pr
    where pr.status = 'pending' and pr.expires_at > now()
    group by pr.user_id
  )
  select p.user_id, p.display_name, p.gender, p.seeking_gender, p.birth_date, p.prefecture, p.plan,
         ap.id, ap.persona_text, ap.hard_constraints, ap.style,
         l.cell_lat, l.cell_lng, l.max_distance_km,
         coalesce(aw.n, 0),
         p.auto_matching
  from public.profiles p
  join public.agent_personas ap on ap.user_id = p.user_id and ap.is_active
  left join reported r on r.reported_id = p.user_id
  left join awaiting aw on aw.user_id = p.user_id
  left join public.user_locations l
    on l.user_id = p.user_id and l.updated_at > now() - interval '90 days'
  where p.status = 'active'
    and p.age_verified_at is not null
    and p.reverification_requested_at is null
    and p.prefecture in (select code from areas)
    and p.gender is not null
    and p.seeking_gender is not null
    and p.birth_date is not null
    and coalesce(r.open_reports, 0) < (select n from threshold)
    and coalesce(r.open_minor_reports, 0) = 0
    and not exists (select 1 from public.review_accounts ra where ra.user_id = p.user_id)
    and public.recently_active(p.last_active_at);
$$;
revoke all on function public.list_matching_candidates() from public, anon, authenticated;
grant execute on function public.list_matching_candidates() to service_role;

-- 挙動テストの対象の候補（前の版は 20261128100000_test_matching.sql）：list_matching_candidates と同じく、
-- 最後の列に auto_matching を足す
drop function public.list_test_matching_candidates();
create function public.list_test_matching_candidates()
returns table (
  user_id uuid,
  display_name text,
  gender public.gender,
  seeking_gender public.gender,
  birth_date date,
  prefecture text,
  plan text,
  persona_id uuid,
  persona_text text,
  hard_constraints jsonb,
  style jsonb,
  cell_lat integer,
  cell_lng integer,
  max_distance_km smallint,
  pending_proposals integer,
  auto_matching boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  with areas as (
    select jsonb_array_elements_text(value) as code
    from public.service_settings where key = 'service_area_prefectures'
  ),
  threshold as (
    select coalesce((select (value #>> '{}')::int from public.service_settings
                     where key = 'report_suspend_threshold'), 3) as n
  ),
  reported as (
    select reported_id,
           count(*) as open_reports,
           count(*) filter (where category = 'minor') as open_minor_reports
    from public.reports where status = 'open' group by reported_id
  ),
  awaiting as (
    select pr.user_id, count(*)::int as n
    from public.proposals pr
    where pr.status = 'pending' and pr.expires_at > now()
    group by pr.user_id
  )
  select p.user_id, p.display_name, p.gender, p.seeking_gender, p.birth_date, p.prefecture, p.plan,
         ap.id, ap.persona_text, ap.hard_constraints, ap.style,
         l.cell_lat, l.cell_lng, l.max_distance_km,
         coalesce(aw.n, 0),
         p.auto_matching
  from public.profiles p
  join public.review_accounts ra
    on ra.user_id = p.user_id and ra.role in ('counterpart', 'tester')
  join public.agent_personas ap on ap.user_id = p.user_id and ap.is_active
  left join reported r on r.reported_id = p.user_id
  left join awaiting aw on aw.user_id = p.user_id
  left join public.user_locations l
    on l.user_id = p.user_id and l.updated_at > now() - interval '90 days'
  where p.status = 'active'
    and p.age_verified_at is not null
    and p.reverification_requested_at is null
    and p.prefecture in (select code from areas)
    and p.gender is not null
    and p.seeking_gender is not null
    and p.birth_date is not null
    and coalesce(r.open_reports, 0) < (select n from threshold)
    and coalesce(r.open_minor_reports, 0) = 0
    and (ra.role = 'counterpart' or public.recently_active(p.last_active_at));
$$;
comment on function public.list_test_matching_candidates() is
  '事前登録の間の挙動テストの、毎晩の AIマッチングの候補（架空の利用者とテスト用アカウントだけ。設計判断 141）';
revoke all on function public.list_test_matching_candidates() from public, anon, authenticated;
grant execute on function public.list_test_matching_candidates() to service_role;

-- -----------------------------------------------------------------------------
-- 15. 会話を止めるきっかけ（トリガー）
--   ブロック（block_user でも、RLS をとおした追加でも）：その2人の会話を止め、返事を待っている提案を期限切れにする
--   （block_user と同じ。相手にブロックが分からないよう、利用停止・退会のときと同じ見え方にする）
--   利用停止（banned）・退会（deleted）：その人の会話を止め、返事を待っている提案を期限切れにする
-- -----------------------------------------------------------------------------
create function private.end_talks_on_block()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.end_talk(s.id, 'blocked', true)
  from public.agent_sessions s
  where least(s.user_a, s.user_b) = least(new.blocker_id, new.blocked_id)
    and greatest(s.user_a, s.user_b) = greatest(new.blocker_id, new.blocked_id)
    and s.turns_per_day is not null
    and s.status in ('running', 'talking', 'done');
  return null;
end;
$$;
revoke all on function private.end_talks_on_block() from public;

create trigger blocks_end_talks
  after insert on public.blocks
  for each row execute function private.end_talks_on_block();

create function private.end_talks_on_unavailable()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.end_talk(s.id, 'unavailable', true)
  from public.agent_sessions s
  where new.user_id in (s.user_a, s.user_b)
    and s.turns_per_day is not null
    and (s.status in ('running', 'talking')
         or (s.status = 'done' and exists (
               select 1 from public.agent_messages m where m.session_id = s.id and m.visible_at > now())));
  return null;
end;
$$;
revoke all on function private.end_talks_on_unavailable() from public;

create trigger profiles_end_talks_on_unavailable
  after update of status on public.profiles
  for each row
  when (new.status in ('banned', 'deleted') and old.status is distinct from new.status)
  execute function private.end_talks_on_unavailable();
