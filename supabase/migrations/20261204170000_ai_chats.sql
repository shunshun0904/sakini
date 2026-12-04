-- =============================================================================
-- AIとの会話：人が、AIマッチングの提案のお相手の AI と話す（設計判断 190。オーナーの判断 2026-12-04）
--   提案を受けた人（話す人）が、返事をする前に、お相手（持ち主）の AI に質問できる。AI は、持ち主の人物像
--   （質問票とプロフィールから作ったもの）と、AIどうしの会話だけをもとに答える（ワーカーの engine/chat.py）。
--   ・話せるのは、自分宛ての提案が返事待ちで期限内のお相手の AI だけ。お相手が見送っていても話せる（見送りは伝えない）
--   ・年齢確認が済んだ人どうしだけ。持ち主が設定で止めている（profiles.ai_chat_open）・どちらかがブロックしている・
--     利用停止・本人確認のやり直し中・お相手がお休み中のときは話せない（話す人には理由を分けて伝えない）
--   ・1人のお相手の AI と1日10回まで、1日3人まで（日本時間の0時に戻る。service_settings で変えられる）。
--     全員の分を合わせた1日のトークンにも上限を置く（毎晩の会話の daily_token_limit とは別）
--   ・会話は持ち主が読める（話す人には先に伝える。画面は #231-2）。持ち主には知らせない（ホームの数と提案の画面で見る）
--   ・話す人の質問は、返事を作るのと同じ Claude の呼び出しで確かめ（性的な内容・攻撃的な言い方・勧誘など）、
--     見つかったら残して運営に知らせる。その質問と返事は持ち主には見せない。連絡先・URL はワーカーがはじく
--   ・全体のスイッチ（ai_chat_enabled）は、画面と規約がそろうまで止めておく
-- 流れ：Web が begin_ai_chat_turn（本人のトークン）で質問を残す → ワーカーが ai_chat_context で読み、Claude で
--       返事を作り、answer_ai_chat_turn で残す（作れなければ discard_ai_chat_turn で消す）
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 設定
-- -----------------------------------------------------------------------------
insert into public.service_settings (key, value, description) values
  ('ai_chat_enabled', 'false',
   'AIとの会話（提案のお相手の AI と話す。設計判断 190）を使えるか。画面と規約がそろうまで false'),
  ('ai_chat_turns_per_day', '10',
   'AIとの会話：1人のお相手の AI と1日に話せる回数（質問と返事で1回。日本時間の0時に戻る）'),
  ('ai_chat_people_per_day', '3',
   'AIとの会話：1日に話せるお相手の人数（日本時間の0時に戻る）'),
  ('ai_chat_daily_token_limit', '5000000',
   'AIとの会話：全員の分を合わせた1日（日本時間）のトークンの上限。超えたら、その日は新しい質問を受け付けない（毎晩の会話の daily_token_limit とは別）')
on conflict (key) do nothing;

-- -----------------------------------------------------------------------------
-- 持ち主の設定：提案のお相手が、自分の AI と話せるか（既定は話せる。本人が設定で切り替える）
-- -----------------------------------------------------------------------------
alter table public.profiles add column ai_chat_open boolean not null default true;
comment on column public.profiles.ai_chat_open is
  'AIとの会話（設計判断 190）：AIマッチングの提案のお相手が、自分の AI と話せるか。本人が設定で切り替える';
grant update (ai_chat_open) on public.profiles to authenticated;

-- -----------------------------------------------------------------------------
-- ai_chats：話す人と、お相手の AI の会話（話す人宛ての提案ごとに1つ）
-- -----------------------------------------------------------------------------
create table public.ai_chats (
  id uuid primary key default gen_random_uuid(),
  proposal_id uuid not null unique references public.proposals (id) on delete cascade,
  session_id uuid not null references public.agent_sessions (id) on delete cascade,
  talker_id uuid not null references public.profiles (user_id) on delete cascade,
  owner_id uuid not null references public.profiles (user_id) on delete cascade,
  enjoyed_at timestamptz,
  last_turn_at timestamptz,
  created_at timestamptz not null default now(),
  constraint ai_chats_distinct_users check (talker_id <> owner_id)
);
comment on table public.ai_chats is
  'AIとの会話（設計判断 190）：話す人（talker_id）が、提案のお相手（owner_id）の AI と話した会話。話す人宛ての提案ごとに1つ';
comment on column public.ai_chats.proposal_id is '話す人宛ての提案';
comment on column public.ai_chats.session_id is
  '提案のもとになった AIどうしの会話（持ち主は、自分宛ての提案の会話から、この会話を見つける）';
comment on column public.ai_chats.enjoyed_at is
  '話す人が「楽しかった」を押した時刻（AIのモテを数える。利用者のトークンでは読めない）';

create index ai_chats_session_id_idx on public.ai_chats (session_id);
create index ai_chats_talker_id_idx on public.ai_chats (talker_id);
create index ai_chats_owner_id_idx on public.ai_chats (owner_id, created_at desc);

-- -----------------------------------------------------------------------------
-- ai_chat_turns：質問と、AI の返事（1往復で1行。返事を作っている間は answer が空）
-- -----------------------------------------------------------------------------
create table public.ai_chat_turns (
  id bigint generated always as identity primary key,
  chat_id uuid not null references public.ai_chats (id) on delete cascade,
  question text not null check (char_length(question) between 1 and 300),
  answer text check (answer is null or char_length(answer) between 1 and 1000),
  hidden_from_owner boolean not null default false,
  token_usage jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  answered_at timestamptz,
  constraint ai_chat_turns_answered check ((answer is null) = (answered_at is null))
);
comment on table public.ai_chat_turns is
  'AIとの会話の、質問と AI の返事（設計判断 190）。返事を作っている間は answer が空。作れなかった質問は消す';
comment on column public.ai_chat_turns.hidden_from_owner is
  '質問に運営が確かめる内容（勧誘の前ぶれを除く）が見つかった。持ち主には見せない';
comment on column public.ai_chat_turns.token_usage is '返事を作るのに使ったトークン（利用者のトークンでは読めない）';

create index ai_chat_turns_chat_id_idx on public.ai_chat_turns (chat_id, created_at);

-- -----------------------------------------------------------------------------
-- ai_chat_flags：話す人の質問に見つかった、出るべきでない内容（運営が確かめる。利用者からは読めない）
-- 会話が消えても（退会など）、抜き書きは残す（conversation_flags と同じ。運営の確かめと対応のため）
-- -----------------------------------------------------------------------------
create table public.ai_chat_flags (
  id uuid primary key default gen_random_uuid(),
  turn_id bigint references public.ai_chat_turns (id) on delete set null,
  -- 質問した人（話す人）
  flagged_user_id uuid not null references public.profiles (user_id) on delete cascade,
  category public.conversation_flag_category not null,
  excerpt text not null check (char_length(excerpt) between 1 and 200),
  status public.report_status not null default 'open',
  resolved_by uuid references auth.users (id) on delete set null,
  resolved_at timestamptz,
  created_at timestamptz not null default now()
);
comment on table public.ai_chat_flags is
  'AIとの会話で、話す人の質問に見つかった出るべきでない内容（設計判断 190。参照と対応は運営者だけ）';

create index ai_chat_flags_status_idx on public.ai_chat_flags (status, created_at desc);
create index ai_chat_flags_turn_id_idx on public.ai_chat_flags (turn_id);
create index ai_chat_flags_flagged_user_id_idx on public.ai_chat_flags (flagged_user_id);
create index ai_chat_flags_resolved_by_idx on public.ai_chat_flags (resolved_by);

-- -----------------------------------------------------------------------------
-- 全員の分を合わせた、日本時間の日ごとのトークン（1日の上限に使う。作れなかった返事の分も数える）
-- -----------------------------------------------------------------------------
create table private.ai_chat_daily_usage (
  day date primary key,
  total_tokens bigint not null default 0 check (total_tokens >= 0),
  replies integer not null default 0 check (replies >= 0),
  updated_at timestamptz not null default now()
);
comment on table private.ai_chat_daily_usage is
  'AIとの会話の、日本時間の日ごとのトークンと返事の数（設計判断 190。1日の上限 ai_chat_daily_token_limit に使う）';

-- -----------------------------------------------------------------------------
-- 権限：話す人と持ち主が読むだけ。書くのは下の関数だけ
-- -----------------------------------------------------------------------------
alter table public.ai_chats enable row level security;
alter table public.ai_chat_turns enable row level security;
alter table public.ai_chat_flags enable row level security;
revoke all on public.ai_chats, public.ai_chat_turns, public.ai_chat_flags from anon, authenticated;

-- 「楽しかった」（enjoyed_at）は渡さない（持ち主に個別に見せない。話す人には ai_chat_status が返す）
grant select (id, proposal_id, session_id, talker_id, owner_id, last_turn_at, created_at)
  on public.ai_chats to authenticated;
-- 使ったトークンと、持ち主に見せない印は渡さない（select * ではなく、列を書いて読む）
grant select (id, chat_id, question, answer, created_at, answered_at)
  on public.ai_chat_turns to authenticated;

create policy ai_chats_select_participant
  on public.ai_chats for select to authenticated
  using ((select auth.uid()) in (talker_id, owner_id));
comment on policy ai_chats_select_participant on public.ai_chats is '話す人と、AI の持ち主だけが参照する';

create policy ai_chat_turns_select_participant
  on public.ai_chat_turns for select to authenticated
  using (
    exists (
      select 1 from public.ai_chats c
      where c.id = ai_chat_turns.chat_id
        and (
          c.talker_id = (select auth.uid())
          or (
            c.owner_id = (select auth.uid())
            and ai_chat_turns.answered_at is not null
            and not ai_chat_turns.hidden_from_owner
          )
        )
    )
  );
comment on policy ai_chat_turns_select_participant on public.ai_chat_turns is
  '話す人は自分の質問と返事をすべて、持ち主は返事が済んだもの（運営が確かめる内容が見つかった質問を除く）を参照する';

-- -----------------------------------------------------------------------------
-- 中で使う関数
-- -----------------------------------------------------------------------------
create or replace function private.ai_chat_enabled()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select (s.value #>> '{}')::boolean from public.service_settings s where s.key = 'ai_chat_enabled'),
    false
  );
$$;
revoke all on function private.ai_chat_enabled() from public;

create or replace function private.ai_chat_setting(p_key text, p_default bigint)
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select (s.value #>> '{}')::bigint from public.service_settings s where s.key = p_key),
    p_default
  );
$$;
revoke all on function private.ai_chat_setting(text, bigint) from public;

-- 提案を受けた人（p_proposal.user_id）が、いま、お相手（counterpart_id）の AI と話せるか。
-- 全体のスイッチと1日の上限は見ない（呼ぶ側で見る）
create or replace function private.ai_chat_open_for(p_proposal public.proposals)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_proposal.status = 'pending'
    and p_proposal.expires_at > now()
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

-- 日本時間の今日の0時
create or replace function private.ai_chat_day_start()
returns timestamptz
language sql
stable
set search_path = ''
as $$
  select ((now() at time zone 'Asia/Tokyo')::date)::timestamp at time zone 'Asia/Tokyo';
$$;
revoke all on function private.ai_chat_day_start() from public;

-- 使ったトークンを、日本時間の今日の分に足す（p_replies は作れた返事の数）
create or replace function private.add_ai_chat_usage(p_token_usage jsonb, p_replies integer)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into private.ai_chat_daily_usage as u (day, total_tokens, replies)
  values (
    (now() at time zone 'Asia/Tokyo')::date,
    case when jsonb_typeof(p_token_usage -> 'total_tokens') = 'number'
         then greatest((p_token_usage ->> 'total_tokens')::numeric, 0)::bigint
         else 0 end,
    p_replies
  )
  on conflict (day) do update
    set total_tokens = u.total_tokens + excluded.total_tokens,
        replies = u.replies + excluded.replies,
        updated_at = now();
$$;
revoke all on function private.add_ai_chat_usage(jsonb, integer) from public;

-- 質問が1つもない会話を消す（作れなかった質問を消したあと）
create or replace function private.delete_empty_ai_chat(p_chat_id uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  delete from public.ai_chats c
  where c.id = p_chat_id
    and not exists (select 1 from public.ai_chat_turns t where t.chat_id = c.id);
$$;
revoke all on function private.delete_empty_ai_chat(uuid) from public;

-- -----------------------------------------------------------------------------
-- 話す人：質問を残す（本人のトークンで呼ぶ）。返事はワーカーが作る
--   0A000 使えない（全体のスイッチ）・P0002 自分宛ての提案がない・55000 このお相手の AI とはいま話せない・
--   55P03 前の質問の返事を作っている・54000 今日の上限（hint：turns＝このお相手と話せる回数、people＝人数）・
--   53000 全員の分の今日のトークンの上限
-- -----------------------------------------------------------------------------
create or replace function public.begin_ai_chat_turn(p_proposal_id uuid, p_question text)
returns table (
  chat_id uuid,
  turn_id bigint,
  turns_today integer,
  turns_per_day integer,
  people_today integer,
  people_per_day integer
)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_me uuid := auth.uid();
  v_day_start timestamptz := private.ai_chat_day_start();
  v_question text := btrim(coalesce(p_question, ''));
  v_proposal public.proposals;
  v_chat_id uuid;
  v_turns_per_day integer := private.ai_chat_setting('ai_chat_turns_per_day', 10);
  v_people_per_day integer := private.ai_chat_setting('ai_chat_people_per_day', 3);
  v_turns integer := 0;
  v_people integer;
  v_turn_id bigint;
begin
  if v_me is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if char_length(v_question) not between 1 and 300 then
    raise exception 'question must be 1 to 300 characters' using errcode = '22023';
  end if;
  if not private.ai_chat_enabled() then
    raise exception 'ai chat is disabled' using errcode = '0A000';
  end if;

  select * into v_proposal from public.proposals p where p.id = p_proposal_id and p.user_id = v_me;
  if not found then
    raise exception 'proposal not found' using errcode = 'P0002';
  end if;

  -- 同じ人の質問を1つずつ受け付ける（同時に送っても、1日の上限を超えない）
  perform pg_advisory_xact_lock(hashtextextended('ai_chat:' || v_me::text, 0));

  if not private.ai_chat_open_for(v_proposal) then
    raise exception 'ai chat is not available for this proposal' using errcode = '55000';
  end if;

  select c.id into v_chat_id from public.ai_chats c where c.proposal_id = v_proposal.id;
  if v_chat_id is not null then
    -- 返事を作っている間は、次の質問を受け付けない。3分より前から返事のない質問は、止まったものとして消す
    if exists (
      select 1 from public.ai_chat_turns t
      where t.chat_id = v_chat_id and t.answer is null and t.created_at > now() - interval '3 minutes'
    ) then
      raise exception 'the previous question is being answered' using errcode = '55P03';
    end if;
    delete from public.ai_chat_turns t where t.chat_id = v_chat_id and t.answer is null;
    select count(*)::int into v_turns
    from public.ai_chat_turns t
    where t.chat_id = v_chat_id and t.created_at >= v_day_start;
  end if;
  if v_turns >= v_turns_per_day then
    raise exception 'daily turn limit reached' using errcode = '54000', hint = 'turns';
  end if;

  select count(distinct c.id)::int into v_people
  from public.ai_chats c
  join public.ai_chat_turns t on t.chat_id = c.id
  where c.talker_id = v_me and t.created_at >= v_day_start;
  if v_turns = 0 then
    -- 今日はじめて話すお相手
    if v_people >= v_people_per_day then
      raise exception 'daily people limit reached' using errcode = '54000', hint = 'people';
    end if;
    v_people := v_people + 1;
  end if;

  if coalesce(
    (select u.total_tokens from private.ai_chat_daily_usage u
     where u.day = (now() at time zone 'Asia/Tokyo')::date),
    0
  ) >= private.ai_chat_setting('ai_chat_daily_token_limit', 5000000) then
    raise exception 'daily token limit for ai chat reached' using errcode = '53000';
  end if;

  if v_chat_id is null then
    insert into public.ai_chats (proposal_id, session_id, talker_id, owner_id)
    values (v_proposal.id, v_proposal.session_id, v_me, v_proposal.counterpart_id)
    returning id into v_chat_id;
  end if;

  insert into public.ai_chat_turns (chat_id, question)
  values (v_chat_id, v_question)
  returning id into v_turn_id;

  return query select v_chat_id, v_turn_id, v_turns + 1, v_turns_per_day, v_people, v_people_per_day;
end;
$$;
comment on function public.begin_ai_chat_turn(uuid, text) is
  'AIとの会話（設計判断 190）：話す人が、提案のお相手の AI への質問を残す。返事はワーカーが作る';
revoke all on function public.begin_ai_chat_turn(uuid, text) from public, anon;
grant execute on function public.begin_ai_chat_turn(uuid, text) to authenticated, service_role;

-- 話す人：返事を待たずに終わった質問を取り消す（ワーカーに届かなかったとき）。本人の、返事のない質問だけ
create or replace function public.cancel_my_ai_chat_turn(p_turn_id bigint)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_chat_id uuid;
begin
  delete from public.ai_chat_turns t
  using public.ai_chats c
  where t.id = p_turn_id
    and c.id = t.chat_id
    and c.talker_id = (select auth.uid())
    and t.answer is null
  returning t.chat_id into v_chat_id;
  if v_chat_id is not null then
    perform private.delete_empty_ai_chat(v_chat_id);
  end if;
end;
$$;
comment on function public.cancel_my_ai_chat_turn(bigint) is
  'AIとの会話（設計判断 190）：話す人が、返事を作れなかった自分の質問を取り消す';
revoke all on function public.cancel_my_ai_chat_turn(bigint) from public, anon;
grant execute on function public.cancel_my_ai_chat_turn(bigint) to authenticated, service_role;

-- 話す人：自分宛ての提案で、お相手の AI といま話せるかと、今日の回数（理由は分けて返さない）
create or replace function public.ai_chat_status(p_proposal_id uuid)
returns table (
  enabled boolean,
  available boolean,
  chat_id uuid,
  enjoyed boolean,
  turns_today integer,
  turns_per_day integer,
  people_today integer,
  people_per_day integer
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_me uuid := auth.uid();
  v_day_start timestamptz := private.ai_chat_day_start();
  v_enabled boolean := private.ai_chat_enabled();
  v_proposal public.proposals;
  v_chat public.ai_chats;
  v_turns integer := 0;
  v_people integer;
begin
  select * into v_proposal from public.proposals p where p.id = p_proposal_id and p.user_id = v_me;
  if not found then
    raise exception 'proposal not found' using errcode = 'P0002';
  end if;

  select * into v_chat from public.ai_chats c where c.proposal_id = p_proposal_id;
  if v_chat.id is not null then
    select count(*)::int into v_turns
    from public.ai_chat_turns t
    where t.chat_id = v_chat.id and t.created_at >= v_day_start;
  end if;

  select count(distinct c.id)::int into v_people
  from public.ai_chats c
  join public.ai_chat_turns t on t.chat_id = c.id
  where c.talker_id = v_me and t.created_at >= v_day_start;

  return query select
    v_enabled,
    v_enabled and private.ai_chat_open_for(v_proposal),
    v_chat.id,
    v_chat.enjoyed_at is not null,
    v_turns,
    private.ai_chat_setting('ai_chat_turns_per_day', 10)::integer,
    v_people,
    private.ai_chat_setting('ai_chat_people_per_day', 3)::integer;
end;
$$;
comment on function public.ai_chat_status(uuid) is
  'AIとの会話（設計判断 190）：話す人が、自分宛ての提案のお相手の AI といま話せるかと、今日の回数を見る';
revoke all on function public.ai_chat_status(uuid) from public, anon;
grant execute on function public.ai_chat_status(uuid) to authenticated, service_role;

-- 話す人：「楽しかった」を付ける・外す（返事が1つ以上ある会話だけ）
create or replace function public.set_ai_chat_enjoyed(p_proposal_id uuid, p_enjoyed boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.ai_chats c
  set enjoyed_at = case when p_enjoyed then coalesce(c.enjoyed_at, now()) else null end
  where c.proposal_id = p_proposal_id
    and c.talker_id = (select auth.uid())
    and exists (select 1 from public.ai_chat_turns t where t.chat_id = c.id and t.answer is not null);
  if not found then
    raise exception 'chat not found' using errcode = 'P0002';
  end if;
end;
$$;
comment on function public.set_ai_chat_enjoyed(uuid, boolean) is
  'AIとの会話（設計判断 190）：話す人が「楽しかった」を付ける・外す（AIのモテを数える）';
revoke all on function public.set_ai_chat_enjoyed(uuid, boolean) from public, anon;
grant execute on function public.set_ai_chat_enjoyed(uuid, boolean) to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- ワーカー（service role だけ）
-- -----------------------------------------------------------------------------

-- 返事を作るのに使うもの：持ち主の人物像とプロフィール、話す人の名前、AIどうしの会話、これまでの質問と返事（20往復まで）。
-- available は、いまも話せるか（質問を残したあとにブロックされたなど）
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
comment on function public.ai_chat_context(bigint) is
  'AIとの会話（設計判断 190）：ワーカーが返事を作るのに使うもの（service role だけ）';
revoke all on function public.ai_chat_context(bigint) from public, anon, authenticated;
grant execute on function public.ai_chat_context(bigint) to service_role;

-- 返事を残す。p_concerns（[{category, excerpt}]）は、話す人の質問に見つかった出るべきでない内容。
-- 知らない種類と空の抜き書きは残さない。質問が取り消されていた・すでに返事があるときは false（使ったトークンは数える）
create or replace function public.answer_ai_chat_turn(
  p_turn_id bigint,
  p_answer text,
  p_token_usage jsonb,
  p_concerns jsonb
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_answer text := btrim(coalesce(p_answer, ''));
  v_chat public.ai_chats;
begin
  if char_length(v_answer) not between 1 and 1000 then
    raise exception 'answer must be 1 to 1000 characters' using errcode = '22023';
  end if;

  select c.* into v_chat
  from public.ai_chats c
  join public.ai_chat_turns t on t.chat_id = c.id
  where t.id = p_turn_id and t.answer is null
  for update of t;
  if not found then
    perform private.add_ai_chat_usage(p_token_usage, 0);
    return false;
  end if;

  insert into public.ai_chat_flags (turn_id, flagged_user_id, category, excerpt)
  select p_turn_id, v_chat.talker_id, (c ->> 'category')::public.conversation_flag_category,
         left(btrim(c ->> 'excerpt'), 200)
  from jsonb_array_elements(
    case when jsonb_typeof(p_concerns) = 'array' then p_concerns else '[]'::jsonb end
  ) as c
  where jsonb_typeof(c) = 'object'
    and c ->> 'category' = any (enum_range(null::public.conversation_flag_category)::text[])
    and coalesce(btrim(c ->> 'excerpt'), '') <> '';

  update public.ai_chat_turns t
  set answer = v_answer,
      answered_at = now(),
      token_usage = coalesce(p_token_usage, '{}'::jsonb),
      -- 運営が確かめる内容（勧誘の前ぶれを除く）が見つかった質問は、持ち主には見せない
      hidden_from_owner = exists (
        select 1 from public.ai_chat_flags f
        where f.turn_id = p_turn_id and f.category <> 'solicitation_sign'
      )
  where t.id = p_turn_id;

  update public.ai_chats set last_turn_at = now() where id = v_chat.id;
  perform private.add_ai_chat_usage(p_token_usage, 1);
  return true;
end;
$$;
comment on function public.answer_ai_chat_turn(bigint, text, jsonb, jsonb) is
  'AIとの会話（設計判断 190）：ワーカーが作った返事と、質問に見つかった出るべきでない内容を残す（service role だけ）';
revoke all on function public.answer_ai_chat_turn(bigint, text, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.answer_ai_chat_turn(bigint, text, jsonb, jsonb) to service_role;

-- 返事を作れなかった質問を消す（使ったトークンは数える）。質問がなくなった会話も消す
create or replace function public.discard_ai_chat_turn(p_turn_id bigint, p_token_usage jsonb default '{}'::jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_chat_id uuid;
begin
  delete from public.ai_chat_turns t
  where t.id = p_turn_id and t.answer is null
  returning t.chat_id into v_chat_id;
  if v_chat_id is not null then
    perform private.delete_empty_ai_chat(v_chat_id);
  end if;
  perform private.add_ai_chat_usage(p_token_usage, 0);
end;
$$;
comment on function public.discard_ai_chat_turn(bigint, jsonb) is
  'AIとの会話（設計判断 190）：ワーカーが、返事を作れなかった質問を消す（service role だけ）';
revoke all on function public.discard_ai_chat_turn(bigint, jsonb) from public, anon, authenticated;
grant execute on function public.discard_ai_chat_turn(bigint, jsonb) to service_role;

-- -----------------------------------------------------------------------------
-- 退会：話した会話と、自分の AI と話された会話を消す（退会は profiles を消さないので、on delete cascade では消えない）。
-- 質問に見つかった出るべきでない内容の抜き書き（ai_chat_flags）は、運営の確かめのため残す
-- -----------------------------------------------------------------------------
create or replace function private.delete_ai_chats_on_withdrawal()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.ai_chats c where c.talker_id = new.user_id or c.owner_id = new.user_id;
  return null;
end;
$$;
revoke all on function private.delete_ai_chats_on_withdrawal() from public;

create trigger profiles_ai_chats_on_withdrawal
  after update of status on public.profiles
  for each row
  when (new.status = 'deleted' and old.status <> 'deleted')
  execute function private.delete_ai_chats_on_withdrawal();

-- -----------------------------------------------------------------------------
-- 回数制限（lib/rate-limit.ts の USER_RATE_LIMITS と同じ名前）
-- -----------------------------------------------------------------------------
insert into private.rate_limit_rules (name, max_count, window_seconds, description) values
  ('aiChat', 60, 3600,
   'AIとの会話で質問を送る・「楽しかった」を付ける（1日に話せる回数と人数は DB 関数が別に数える。ここでは押し続けるのを止める。設計判断 190）');

-- -----------------------------------------------------------------------------
-- 運営への通知（前の版は 20261124170000_message_cautions.sql）：AIとの会話の質問に見つかった内容を足す
-- -----------------------------------------------------------------------------
alter table public.ops_alerts drop constraint ops_alerts_kind_check;
alter table public.ops_alerts add constraint ops_alerts_kind_check
  check (kind in ('report_spike', 'review_backlog', 'message_caution', 'ai_chat_flag'));

create or replace function public.claim_ops_alerts(p_now timestamptz default now())
returns table (
  kind text,
  item_count integer,
  age_count integer,
  photo_count integer,
  oldest_at timestamptz,
  threshold integer,
  window_hours integer,
  notified_at timestamptz
)
language sql
security definer
set search_path = ''
as $$
  with settings as (
    select
      coalesce((select (value #>> '{}')::int from public.service_settings
                where key = 'report_spike_threshold'), 5) as spike_threshold,
      coalesce((select (value #>> '{}')::int from public.service_settings
                where key = 'report_spike_window_hours'), 24) as spike_window,
      coalesce((select (value #>> '{}')::int from public.service_settings
                where key = 'review_backlog_hours'), 24) as backlog_hours,
      coalesce((select (value #>> '{}')::int from public.service_settings
                where key = 'ops_alert_cooldown_hours'), 24) as cooldown_hours
  ),
  spike as (
    select 'report_spike'::text as kind,
           count(r.id)::integer as item_count,
           0 as age_count,
           0 as photo_count,
           min(r.created_at) as oldest_at,
           s.spike_threshold as threshold,
           s.spike_window as window_hours
    from settings s
    left join public.reports r
      on r.created_at > p_now - make_interval(hours => s.spike_window)
    group by s.spike_threshold, s.spike_window
  ),
  backlog as (
    select 'review_backlog'::text as kind,
           (b.age_count + b.photo_count)::integer as item_count,
           b.age_count,
           b.photo_count,
           least(b.oldest_age, b.oldest_photo) as oldest_at,
           s.backlog_hours as threshold,
           s.backlog_hours as window_hours
    from settings s
    cross join lateral (
      select
        (select count(*)::integer from public.age_verifications a
         where a.status = 'pending'
           and a.created_at <= p_now - make_interval(hours => s.backlog_hours)) as age_count,
        (select count(*)::integer from public.photos ph
         where ph.review_status = 'pending'
           and ph.created_at <= p_now - make_interval(hours => s.backlog_hours)) as photo_count,
        (select min(a.created_at) from public.age_verifications a
         where a.status = 'pending'
           and a.created_at <= p_now - make_interval(hours => s.backlog_hours)) as oldest_age,
        (select min(ph.created_at) from public.photos ph
         where ph.review_status = 'pending'
           and ph.created_at <= p_now - make_interval(hours => s.backlog_hours)) as oldest_photo
    ) b
  ),
  -- 注意が出たメッセージのうち、運営がまだ確かめていないもの（非表示にしたものは除く。設計判断 79）
  cautions as (
    select 'message_caution'::text as kind,
           count(m.id)::integer as item_count,
           0 as age_count,
           0 as photo_count,
           min(m.created_at) as oldest_at,
           1 as threshold,
           0 as window_hours
    from public.messages m
    where m.caution is not null
      and m.hidden_at is null
      and not exists (select 1 from public.message_caution_reviews r where r.message_id = m.id)
  ),
  -- AIとの会話の質問に見つかった、出るべきでない内容のうち、運営がまだ確かめていないもの（設計判断 190）
  ai_chat_flags as (
    select 'ai_chat_flag'::text as kind,
           count(f.id)::integer as item_count,
           0 as age_count,
           0 as photo_count,
           min(f.created_at) as oldest_at,
           1 as threshold,
           0 as window_hours
    from public.ai_chat_flags f
    where f.status = 'open'
  ),
  due as (
    select * from spike where item_count >= threshold
    union all
    select * from backlog where item_count > 0
    union all
    select * from cautions where item_count > 0
    union all
    select * from ai_chat_flags where item_count > 0
  ),
  claimed as (
    insert into public.ops_alerts as o (kind, last_sent_at)
    select d.kind, p_now from due d
    on conflict (kind) do update
      set last_sent_at = excluded.last_sent_at
      where o.last_sent_at <= p_now - make_interval(hours => (select cooldown_hours from settings))
    returning o.kind, o.last_sent_at
  )
  select d.kind, d.item_count, d.age_count, d.photo_count, d.oldest_at, d.threshold, d.window_hours,
         c.last_sent_at
  from due d
  join claimed c on c.kind = d.kind
  order by d.kind;
$$;

comment on function public.claim_ops_alerts(timestamptz) is
  '運営への通知（通報の急増・審査の滞留・注意のメッセージ・AIとの会話の質問の内容）のうち、送るべきものを取り出して記録する（ワーカーだけが使う）';
