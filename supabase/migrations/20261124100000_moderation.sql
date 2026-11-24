-- =============================================================================
-- 運営による非表示（設計判断 65。設計書「禁止誘引行為の削除」）
-- 通報を受けて、運営がメッセージ・写真・表示名を非表示にできるようにし、その記録を残す。
--   メッセージ：本文を運営だけが見られる hidden_messages に移し、本文は決まった文言に置き換える（元に戻せる）
--   写真：審査の状態を「却下」にする（お相手には出なくなる）
--   表示名：プロフィールと質問票の回答から消す（あなたのAIは夜のバッチで作り直される）
-- 関数は service role だけ。運営者かどうかは API（requireOperator）で確かめてから呼ぶ
-- =============================================================================

alter table public.messages add column hidden_at timestamptz;
comment on column public.messages.hidden_at is
  '運営が非表示にした時刻。元の本文は hidden_messages（運営だけ）に移し、本文は決まった文言に置き換える';

create table public.hidden_messages (
  message_id uuid primary key references public.messages (id) on delete cascade,
  original_body text not null,
  hidden_by uuid references auth.users (id) on delete set null,
  hidden_at timestamptz not null default now(),
  reason text not null check (char_length(reason) between 1 and 500)
);
comment on table public.hidden_messages is '運営が非表示にしたメッセージの元の本文（運営だけが見る）';

alter table public.hidden_messages enable row level security;
revoke all on public.hidden_messages from anon, authenticated;
grant all on public.hidden_messages to service_role;

create table public.moderation_actions (
  id uuid primary key default gen_random_uuid(),
  action text not null check (action in ('hide_message', 'restore_message', 'hide_photo', 'reset_display_name')),
  target_user_id uuid references public.profiles (user_id) on delete set null,
  message_id uuid,
  photo_id uuid,
  report_id uuid references public.reports (id) on delete set null,
  operator_id uuid references auth.users (id) on delete set null,
  reason text not null check (char_length(reason) between 1 and 500),
  created_at timestamptz not null default now()
);
comment on table public.moderation_actions is '運営による非表示の記録（誰が・いつ・何を・なぜ）';

create index moderation_actions_target_idx on public.moderation_actions (target_user_id, created_at desc);

alter table public.moderation_actions enable row level security;
revoke all on public.moderation_actions from anon, authenticated;
grant all on public.moderation_actions to service_role;

-- 非表示にしたメッセージの本文（お相手と本人の画面にはこれが出る）
create or replace function public.hidden_message_body()
returns text
language sql
immutable
set search_path = ''
as $$
  select 'このメッセージは運営が非表示にしました'::text;
$$;
grant execute on function public.hidden_message_body() to anon, authenticated, service_role;

-- -----------------------------------------------------------------------------
-- メッセージを非表示にする（すでに非表示なら何もしない）
-- -----------------------------------------------------------------------------
create or replace function public.moderation_hide_message(
  p_message_id uuid,
  p_operator uuid,
  p_reason text,
  p_report_id uuid default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_message public.messages;
begin
  select * into v_message from public.messages where id = p_message_id for update;
  if not found then
    raise exception 'message not found' using errcode = 'P0002';
  end if;
  if v_message.hidden_at is not null then
    return;
  end if;

  insert into public.hidden_messages (message_id, original_body, hidden_by, reason)
  values (v_message.id, v_message.body, p_operator, p_reason);

  update public.messages
  set body = public.hidden_message_body(), hidden_at = now()
  where id = v_message.id;

  insert into public.moderation_actions (action, target_user_id, message_id, report_id, operator_id, reason)
  values ('hide_message', v_message.sender_id, v_message.id, p_report_id, p_operator, p_reason);
end;
$$;

-- -----------------------------------------------------------------------------
-- 非表示にしたメッセージを元に戻す（非表示でなければ何もしない）
-- -----------------------------------------------------------------------------
create or replace function public.moderation_restore_message(
  p_message_id uuid,
  p_operator uuid,
  p_reason text,
  p_report_id uuid default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_hidden public.hidden_messages;
  v_sender uuid;
begin
  select * into v_hidden from public.hidden_messages where message_id = p_message_id for update;
  if not found then
    return;
  end if;

  update public.messages
  set body = v_hidden.original_body, hidden_at = null
  where id = p_message_id
  returning sender_id into v_sender;

  delete from public.hidden_messages where message_id = p_message_id;

  insert into public.moderation_actions (action, target_user_id, message_id, report_id, operator_id, reason)
  values ('restore_message', v_sender, p_message_id, p_report_id, p_operator, p_reason);
end;
$$;

-- -----------------------------------------------------------------------------
-- 写真を非表示にする（審査の状態を「却下」にする）
-- -----------------------------------------------------------------------------
create or replace function public.moderation_hide_photo(
  p_photo_id uuid,
  p_operator uuid,
  p_reason text,
  p_report_id uuid default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid;
begin
  update public.photos
  set review_status = 'rejected', reject_reason = p_reason, reviewed_by = p_operator, reviewed_at = now()
  where id = p_photo_id
  returning user_id into v_user;
  if not found then
    raise exception 'photo not found' using errcode = 'P0002';
  end if;

  insert into public.moderation_actions (action, target_user_id, photo_id, report_id, operator_id, reason)
  values ('hide_photo', v_user, p_photo_id, p_report_id, p_operator, p_reason);
end;
$$;

-- -----------------------------------------------------------------------------
-- 表示名を初期化する（プロフィールと質問票の回答から消す。質問票の回答が変わるので、
-- あなたのAIは古いとみなされ、夜のバッチで作り直される）
-- -----------------------------------------------------------------------------
create or replace function public.moderation_reset_display_name(
  p_user_id uuid,
  p_operator uuid,
  p_reason text,
  p_report_id uuid default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.profiles set display_name = null where user_id = p_user_id;
  if not found then
    raise exception 'profile not found' using errcode = 'P0002';
  end if;

  delete from public.questionnaire_answers
  where user_id = p_user_id and question_id = 'display_name';
  -- 回答がなかったときも、あなたのAIを作り直す対象にする
  update public.profiles set answers_updated_at = now() where user_id = p_user_id;

  insert into public.moderation_actions (action, target_user_id, report_id, operator_id, reason)
  values ('reset_display_name', p_user_id, p_report_id, p_operator, p_reason);
end;
$$;

revoke all on function public.moderation_hide_message(uuid, uuid, text, uuid) from public, anon, authenticated;
revoke all on function public.moderation_restore_message(uuid, uuid, text, uuid) from public, anon, authenticated;
revoke all on function public.moderation_hide_photo(uuid, uuid, text, uuid) from public, anon, authenticated;
revoke all on function public.moderation_reset_display_name(uuid, uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.moderation_hide_message(uuid, uuid, text, uuid) to service_role;
grant execute on function public.moderation_restore_message(uuid, uuid, text, uuid) to service_role;
grant execute on function public.moderation_hide_photo(uuid, uuid, text, uuid) to service_role;
grant execute on function public.moderation_reset_display_name(uuid, uuid, text, uuid) to service_role;
