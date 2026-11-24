-- =============================================================================
-- 障害などのお知らせ（設計判断 69。設計書の非機能要件「障害時：トップ画面とメールで告知する」）
-- 運営が管理画面でお知らせを出すと、終わりにするまで、トップとログイン後の画面の上部に出る。
-- 「メールで知らせる」を押すと、利用中・お休み中の全員に1回だけ送る（メールの通知の設定によらない）。
-- 新しいお知らせを出すと、前のお知らせは終わる（画面に出るのは、いつも1つ）
-- =============================================================================

create table public.site_notices (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(title) between 1 and 60),
  body text not null check (char_length(body) between 1 and 1000),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  ended_at timestamptz,
  ended_by uuid references auth.users (id) on delete set null,
  emailed_at timestamptz,
  emailed_by uuid references auth.users (id) on delete set null,
  emailed_count integer check (emailed_count >= 0)
);
comment on table public.site_notices is
  '障害などのお知らせ。ended_at が空の間は画面に出す。emailed_at はメールで知らせた時刻（1回だけ）';

-- 画面に出しているお知らせは1つだけ
create unique index site_notices_one_active_idx on public.site_notices ((true)) where ended_at is null;
create index site_notices_created_idx on public.site_notices (created_at desc);

alter table public.site_notices enable row level security;
revoke all on public.site_notices from anon, authenticated;
grant all on public.site_notices to service_role;

-- -----------------------------------------------------------------------------
-- 画面に出すお知らせ（未ログインの画面でも使う。中身は公開してよいものだけ）
-- -----------------------------------------------------------------------------
create or replace function public.current_site_notice()
returns table (id uuid, title text, body text, created_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select n.id, n.title, n.body, n.created_at
  from public.site_notices n
  where n.ended_at is null
  order by n.created_at desc
  limit 1;
$$;

comment on function public.current_site_notice() is '画面に出しているお知らせ（なければ空）。誰でも読める';
revoke all on function public.current_site_notice() from public;
grant execute on function public.current_site_notice() to anon, authenticated, service_role;

-- -----------------------------------------------------------------------------
-- お知らせを出す（出していたものは終わりにする）。運営者かどうかは API で確かめてから呼ぶ
-- -----------------------------------------------------------------------------
create or replace function public.post_site_notice(p_title text, p_body text, p_operator uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  update public.site_notices
  set ended_at = now(), ended_by = p_operator
  where ended_at is null;

  insert into public.site_notices (title, body, created_by)
  values (p_title, p_body, p_operator)
  returning id into v_id;
  return v_id;
end;
$$;

comment on function public.post_site_notice(text, text, uuid) is
  'お知らせを出す。出していたお知らせは終わりにする（運営の API だけが使う）';
revoke all on function public.post_site_notice(text, text, uuid) from public, anon, authenticated;
grant execute on function public.post_site_notice(text, text, uuid) to service_role;
