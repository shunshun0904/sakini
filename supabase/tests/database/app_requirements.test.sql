-- アプリの最低バージョン：ログインの前（anon）から読め、運営が値を変えると変わる
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

select is(
  (select min_app_version from public.app_requirements()),
  '0.0.0',
  '初めは "0.0.0"（アップデートの案内を出さない）'
);

set local role anon;
select lives_ok($$select * from public.app_requirements()$$, 'ログインの前（anon）から読める');
select throws_ok(
  $$update public.service_settings set value = '"9.9.9"' where key = 'min_app_version'$$,
  '42501', null, 'ログインしていない人は値を変えられない'
);
reset role;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000aa","role":"authenticated"}', true);
select lives_ok($$select * from public.app_requirements()$$, 'ログインした人も読める');
select throws_ok(
  $$update public.service_settings set value = '"9.9.9"' where key = 'min_app_version'$$,
  '42501', null, '利用者も値を変えられない（service_settings を書く権限がない。設計判断 152）'
);
reset role;
select is(
  (select min_app_version from public.app_requirements()),
  '0.0.0',
  '値は変わっていない'
);

update public.service_settings set value = '"0.2.0"' where key = 'min_app_version';
select is(
  (select min_app_version from public.app_requirements()),
  '0.2.0',
  '運営が値を変えると、アプリが読む最低バージョンも変わる'
);

select * from finish();
rollback;
