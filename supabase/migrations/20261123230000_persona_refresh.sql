-- =============================================================================
-- 質問票を直したら、あなたのAI（ペルソナ）を作り直す
--   * 回答を最後に変えた日時を profiles.answers_updated_at に持つ（追加・変更・削除のどれでも）
--   * 回答がペルソナより新しければ「古い」とみなす
--   * Web は質問票の編集を終えたときに作り直し、日次バッチは会話の前に、古いままの人をまとめて作り直す
-- =============================================================================

alter table public.profiles add column answers_updated_at timestamptz;
comment on column public.profiles.answers_updated_at is '質問票の回答を最後に変えた日時（あなたのAIが古いかどうかの判定に使う）';

-- いまある回答から埋める
update public.profiles p
set answers_updated_at = a.latest
from (
  select qa.user_id, max(qa.updated_at) as latest
  from public.questionnaire_answers qa
  group by qa.user_id
) a
where p.user_id = a.user_id;

create or replace function private.touch_answers_updated_at()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.profiles
  set answers_updated_at = now()
  where user_id = coalesce(new.user_id, old.user_id);
  return null;
end;
$$;
revoke all on function private.touch_answers_updated_at() from public;

create trigger questionnaire_answers_touch_profile
  after insert or update or delete on public.questionnaire_answers
  for each row execute function private.touch_answers_updated_at();

-- 本人のあなたのAIが、質問票より古いか（API が本人を確かめてから service role で呼ぶ）
create or replace function public.persona_is_stale(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (
      select p.answers_updated_at > ap.created_at
      from public.profiles p
      join public.agent_personas ap on ap.user_id = p.user_id and ap.is_active
      where p.user_id = p_user_id
    ),
    false
  );
$$;
revoke all on function public.persona_is_stale(uuid) from public, anon, authenticated;
grant execute on function public.persona_is_stale(uuid) to service_role;

-- 日次バッチが会話の前に作り直す人（利用中で、あなたのAIが質問票より古い人。古い順）
create or replace function public.list_stale_personas(p_limit integer default 200)
returns table (user_id uuid)
language sql
stable
security definer
set search_path = ''
as $$
  select p.user_id
  from public.profiles p
  join public.agent_personas ap on ap.user_id = p.user_id and ap.is_active
  where p.status = 'active'
    and p.questionnaire_completed_at is not null
    and p.answers_updated_at > ap.created_at
  order by p.answers_updated_at
  limit greatest(coalesce(p_limit, 0), 0);
$$;
revoke all on function public.list_stale_personas(integer) from public, anon, authenticated;
grant execute on function public.list_stale_personas(integer) to service_role;
