-- =============================================================================
-- 運営者は、二要素認証（認証アプリの TOTP）で入ったときだけ運営者として扱う
--   管理画面と管理 API も同じ条件を確かめる（apps/web/src/lib/auth.ts・admin-page.ts）。
--   ここでは、運営者のトークンで DB を直接読み書きされた場合にも同じ条件を効かせる。
-- =============================================================================
create or replace function public.is_operator()
returns boolean
language sql
stable
set search_path = ''
as $$
  select coalesce(
    (auth.jwt() -> 'app_metadata' ->> 'role') = 'operator'
      and (auth.jwt() ->> 'aal') = 'aal2',
    false
  );
$$;
comment on function public.is_operator() is '運営者ロールで、二要素認証（aal2）で入っているとき true';
