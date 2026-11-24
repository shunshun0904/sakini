-- =============================================================================
-- 通報の種類（設計判断 75）
-- これまでの通報は理由の自由記述だけだった。種類を選んでもらい、運営は急ぐものから確かめる。
--   minor（18歳未満の疑い）：API が運営にすぐメールで知らせる。運営が対応するまで、通報された人を
--   日次バッチの対象から外す（新しいAIマッチングを止めるだけ。成立中のマッチやメッセージはそのまま）
-- 理由の記述は任意にする（「その他」のときだけ必須）
-- =============================================================================

create type public.report_category as enum (
  'minor',          -- 18歳未満の疑い
  'scam',           -- 詐欺・勧誘（お金や投資の話、ほかのサービスへの誘導）
  'married',        -- 既婚者の疑い
  'impersonation',  -- なりすまし（写真やプロフィールが本人でない）
  'harassment',     -- 暴言・嫌がらせ・性的な言動
  'other'
);

-- これまでの通報は「その他」（理由の記述がある）
alter table public.reports add column category public.report_category not null default 'other';
comment on column public.reports.category is
  '通報の種類。minor（18歳未満の疑い）は、運営が対応するまで日次バッチの対象から外す';

alter table public.reports alter column reason drop not null;
alter table public.reports drop constraint reports_reason_check;
alter table public.reports add constraint reports_reason_check
  check (reason is null or char_length(reason) between 1 and 2000);
alter table public.reports add constraint reports_other_needs_reason
  check (category <> 'other' or reason is not null);

grant insert (category) on public.reports to authenticated;

-- 未対応の「18歳未満の疑い」（日次バッチの除外と、管理画面で先に出す）
create index reports_open_minor_idx on public.reports (reported_id)
  where status = 'open' and category = 'minor';

-- -----------------------------------------------------------------------------
-- 日次バッチの対象者（20261123220000_photo_optional.sql から、未対応の「18歳未満の疑い」の通報がある人を外す）
-- -----------------------------------------------------------------------------
create or replace function public.list_matching_candidates()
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
  style jsonb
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
  )
  select p.user_id, p.display_name, p.gender, p.seeking_gender, p.birth_date, p.prefecture, p.plan,
         ap.id, ap.persona_text, ap.hard_constraints, ap.style
  from public.profiles p
  join public.agent_personas ap on ap.user_id = p.user_id and ap.is_active
  left join reported r on r.reported_id = p.user_id
  where p.status = 'active'
    and p.age_verified_at is not null
    and p.prefecture in (select code from areas)
    and p.gender is not null
    and p.seeking_gender is not null
    and p.birth_date is not null
    and coalesce(r.open_reports, 0) < (select n from threshold)
    and coalesce(r.open_minor_reports, 0) = 0;
$$;
