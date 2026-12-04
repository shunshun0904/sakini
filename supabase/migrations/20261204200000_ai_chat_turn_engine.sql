-- =============================================================================
-- AIとの会話の返事に、作った部品の名前と版を残す（設計判断 196。オーナーの判断 2026-12-04）
--   返事の指示の版（ワーカーの AI_CHAT_PROMPT。設計判断 195）は Terraform で切り替えるので、返事ごとに
--   どの版で作ったかを残し、版を変えた前後で、返事や運営への知らせ（勧誘の前ぶれなど）を比べられるようにする。
--   AIどうしの会話（agent_sessions.engine_name・engine_version）にそろえる。
--   ・ワーカーが返事を残すとき（answer_ai_chat_turn）に渡す。返事がまだの質問と、この列を足す前の返事は null
--   ・引数は省ける（null）。このマイグレーションを当ててから前のワーカーが返事を残しても、失敗しない
--   ・利用者には渡さない（ai_chat_turns は列を書いて読ませているので、足した列は読めない）
-- =============================================================================

alter table public.ai_chat_turns
  add column engine_name text
    constraint ai_chat_turns_engine_name_length
    check (engine_name is null or char_length(engine_name) between 1 and 50),
  add column engine_version text
    constraint ai_chat_turns_engine_version_length
    check (engine_version is null or char_length(engine_version) between 1 and 100);
comment on column public.ai_chat_turns.engine_name is
  'AIとの会話：返事を作った部品の名前（本番は claude）。返事がまだの質問と、この列を足す前の返事は null（設計判断 196）';
comment on column public.ai_chat_turns.engine_version is
  'AIとの会話：返事を作った部品の版（例 0.1.0+aichat-v3。末尾が返事の指示の版）。返事がまだの質問と、この列を足す前の返事は null（設計判断 196）';

-- 引数を足すので、前の形を消してから作り直す（前の形が残ると、引数を省いた呼び出しを PostgREST が選べない）
drop function public.answer_ai_chat_turn(bigint, text, jsonb, jsonb);

-- 返事を残す。p_concerns（[{category, excerpt}]）は、話す人の質問に見つかった出るべきでない内容。
-- 知らない種類と空の抜き書きは残さない。質問が取り消されていた・すでに返事があるときは false（使ったトークンは数える）
-- p_engine_name・p_engine_version は、返事を作った部品の名前と版（空なら null として残す）
create function public.answer_ai_chat_turn(
  p_turn_id bigint,
  p_answer text,
  p_token_usage jsonb,
  p_concerns jsonb,
  p_engine_name text default null,
  p_engine_version text default null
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
      engine_name = nullif(btrim(p_engine_name), ''),
      engine_version = nullif(btrim(p_engine_version), ''),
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
comment on function public.answer_ai_chat_turn(bigint, text, jsonb, jsonb, text, text) is
  'AIとの会話（設計判断 190・196）：ワーカーが作った返事と、作った部品の名前と版、質問に見つかった出るべきでない内容を残す（service role だけ）';
revoke all on function public.answer_ai_chat_turn(bigint, text, jsonb, jsonb, text, text) from public, anon, authenticated;
grant execute on function public.answer_ai_chat_turn(bigint, text, jsonb, jsonb, text, text) to service_role;
