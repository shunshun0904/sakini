-- =============================================================================
-- アプリの最低バージョン（設計判断 78）
-- 古いアプリで、DB や API の変更に合わない動きをさせないため、運営が最低バージョンを決め、
-- それより古いアプリでは「アップデートしてください」の画面だけを出す。
-- ログインの前から読める（ログインの画面も古いと困るため）。値は service_settings の min_app_version
-- =============================================================================

insert into public.service_settings (key, value, description)
values ('min_app_version', '"0.0.0"',
        'アプリの最低バージョン（例 "0.2.0"）。これより古いアプリは、アップデートの案内だけを出す。"0.0.0" なら案内しない')
on conflict (key) do nothing;

create or replace function public.app_requirements()
returns table (min_app_version text)
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select value #>> '{}' from public.service_settings where key = 'min_app_version'),
    '0.0.0'
  );
$$;
comment on function public.app_requirements() is 'アプリが起動のときに読む決まり（最低バージョン）。ログインの前から呼べる';

revoke all on function public.app_requirements() from public;
grant execute on function public.app_requirements() to anon, authenticated, service_role;
