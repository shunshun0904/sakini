-- =============================================================================
-- ニックネームと質問票の回答から、AI への指示に文を書き込めないようにする（設計判断 237）
--   どちらも本人が API（PostgREST）で直接書けるので、画面とサーバーの検証を通らない値を DB でも断る。
--   ワーカーも、指示に入れる前に整える（safety.py の safe_name・services.py の sanitize_answers）
-- =============================================================================

-- -----------------------------------------------------------------------------
-- ニックネーム：改行などの制御文字、見えない文字・並びを逆にする文字、文や見出しを組み立てる記号を断る
-- （共有の DISPLAY_NAME_FORBIDDEN と同じ文字）
-- -----------------------------------------------------------------------------
create function private.valid_display_name(p_name text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select char_length(p_name) between 1 and 20
    and p_name = btrim(p_name)
    and p_name !~ '[\u0001-\u001f\u007f-\u009f\u200b\u200c\u200e\u200f\u2028-\u202e\u2060-\u206f\ufeff]'
    and p_name !~ '[<>＜＞{}｛｝\[\]［］()（）「」『』【】〈〉《》〔〕"“”`|｜\\＼/／#＃*＊=＝@＠:：;；,，、。]';
$$;
comment on function private.valid_display_name(text) is
  'ニックネームに使える文字と長さか（AI への指示に文を書き込めないように。設計判断 237）';

alter table public.profiles
  add constraint profiles_display_name_chars
  check (display_name is null or private.valid_display_name(display_name));

-- -----------------------------------------------------------------------------
-- 質問票の回答：文章の設問は字数、それ以外は形（選択肢の値・その並び・はい/いいえ・数の幅）だけを通す。
-- 選択肢そのものは packages/shared の定義にあるので、ここでは、文にならない形（半角の小文字と数字と _）に限る。
-- 文章の設問を足す・字数を変えるときは、この関数も変える（packages/shared/test/questionnaire-db.test.ts が見張る）
-- -----------------------------------------------------------------------------
create function private.valid_questionnaire_answer(p_question_id text, p_answer jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select case
    when p_question_id = 'display_name' then
      -- 文字と長さは、下の別の制約で見る（関数の中から private の関数を呼ぶと、本人の権限では使えない）
      jsonb_typeof(p_answer) = 'string'
    when p_question_id in ('self_intro', 'values_note', 'dealbreakers_note', 'avoid_topics') then
      jsonb_typeof(p_answer) = 'string'
      and char_length(p_answer #>> '{}') <= case p_question_id
        when 'self_intro' then 400
        when 'values_note' then 300
        when 'dealbreakers_note' then 200
        when 'avoid_topics' then 200
      end
      -- 改行とタブは使える
      and (p_answer #>> '{}') !~ '[\u0001-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]'
    else case jsonb_typeof(p_answer)
      when 'boolean' then true
      when 'string' then (p_answer #>> '{}') ~ '^[a-z0-9_]{1,32}$'
      when 'array' then
        jsonb_array_length(p_answer) <= 47
        and not jsonb_path_exists(p_answer, 'strict $[*] ? (!(@.type() == "string" && @ like_regex "^[a-z0-9_]{1,32}$"))')
      when 'object' then
        (p_answer - 'min' - 'max') = '{}'::jsonb
        and jsonb_typeof(p_answer -> 'min') = 'number'
        and jsonb_typeof(p_answer -> 'max') = 'number'
        and (p_answer ->> 'min') ~ '^[0-9]{1,3}$'
        and (p_answer ->> 'max') ~ '^[0-9]{1,3}$'
      else false
    end
  end;
$$;
comment on function private.valid_questionnaire_answer(text, jsonb) is
  '質問票の回答の形と字数が正しいか（AI への指示に文を書き込めないように。設計判断 237）';

alter table public.questionnaire_answers
  add constraint questionnaire_answers_answer_shape
  check (coalesce(private.valid_questionnaire_answer(question_id, answer), false)),
  add constraint questionnaire_answers_display_name_chars
  check (question_id <> 'display_name' or private.valid_display_name(answer #>> '{}'));

-- 制約は書き込む人の権限で動くので、本人とサーバーに実行を許す
revoke all on function private.valid_display_name(text) from public, anon;
revoke all on function private.valid_questionnaire_answer(text, jsonb) from public, anon;
grant execute on function private.valid_display_name(text) to authenticated, service_role;
grant execute on function private.valid_questionnaire_answer(text, jsonb) to authenticated, service_role;
