-- =============================================================================
-- 研究・分析への協力（設計判断 147。Notion SAKINI-108）
--   ・profiles.research_participation：研究・分析に使ってよいか。既定はオン。本人が設定でオフにできる
--     （オフの人の情報は研究・分析に使わない。個人を特定できない統計には含めることがある）
--   ・profiles.research_participation_changed_at：最後に切り替えた日時。オフにした人を、それより後に作る
--     研究用のデータから外したことを確かめるために使う。本人は書けず、切り替えたときにトリガーで入る
--   ・private.research_participants()：研究・分析に使ってよい利用者。研究用のデータを作るときは、必ずこの関数で
--     絞る。AIどうしの会話と判定は、会話した2人ともがここに入るときだけ使う（docs/research.md）
--       - 研究・分析への協力がオン
--       - 研究・分析への利用を書いた規約・プライバシーポリシー（版 2026-11-30。TERMS_VERSION）以降に同意している
--         （前の版に同意した人は、同意し直すまで使わない）
--       - 利用中の状態（利用停止・退会の人は入れない）
--       - 審査用アカウント・架空の利用者・オーナーの挙動テスト用アカウント（review_accounts）でない
--   利用者どうしのメッセージ、写真、年齢確認の書類と自撮り、メールアドレス、位置情報は、研究・分析に使わない
-- =============================================================================

alter table public.profiles
  add column research_participation boolean not null default true,
  add column research_participation_changed_at timestamptz;
comment on column public.profiles.research_participation is
  '研究・分析への協力（設計判断 147）。既定はオン。オフの人の情報は研究・分析に使わない（個人を特定できない統計には含めることがある）';
comment on column public.profiles.research_participation_changed_at is
  '研究・分析への協力を最後に切り替えた日時（トリガーで入る。本人は書けない）';

-- 本人は、研究・分析への協力だけを切り替えられる（行は本人だけ。profiles_update_own）
grant update (research_participation) on public.profiles to authenticated;

create function private.touch_research_participation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.research_participation_changed_at := now();
  return new;
end;
$$;
revoke all on function private.touch_research_participation() from public;

create trigger profiles_research_participation_changed
  before update of research_participation on public.profiles
  for each row
  when (old.research_participation is distinct from new.research_participation)
  execute function private.touch_research_participation();

create function private.research_participants()
returns table (user_id uuid)
language sql
stable
set search_path = ''
as $$
  select p.user_id
  from public.profiles p
  where p.research_participation
    and p.terms_version >= '2026-11-30'
    and p.status in ('onboarding', 'waitlisted', 'active', 'paused')
    and not exists (select 1 from public.review_accounts ra where ra.user_id = p.user_id);
$$;
comment on function private.research_participants() is
  '研究・分析に使ってよい利用者（設計判断 147）。協力がオン・研究への利用を書いた規約の版（2026-11-30）以降に同意・利用中・審査用や架空の利用者でない。運営が研究用のデータを作るときだけ使う';
revoke all on function private.research_participants() from public;
