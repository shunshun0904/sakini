-- 障害などのお知らせ：誰でも今のお知らせを読め、表そのものと出す関数は運営（service role）だけ
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

-- ローカルに残っているお知らせの影響を受けないよう、このトランザクションの中だけ消す
delete from public.site_notices;

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                        raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
values ('00000000-0000-0000-0000-000000000000', '0c000001-0000-0000-0000-000000000001', 'authenticated',
        'authenticated', 'notice-user@example.com', '', now(), '{"provider":"email","providers":["email"]}', '{}',
        now(), now()),
       ('00000000-0000-0000-0000-000000000000', '0c000009-0000-0000-0000-000000000009', 'authenticated',
        'authenticated', 'notice-ops@example.com', '', now(), '{"provider":"email","providers":["email"]}', '{}',
        now(), now());

select is((select count(*)::int from public.current_site_notice()), 0, 'お知らせがなければ空');

select lives_ok(
  $$select public.post_site_notice('つながりにくくなっています', 'ただいま調べています。',
      '0c000009-0000-0000-0000-000000000009')$$,
  '運営はお知らせを出せる'
);

-- 未ログインでも、ログイン中でも、今のお知らせは読める。表そのものは読めない
set local role anon;
select results_eq(
  $$select title, body from public.current_site_notice()$$,
  $$values ('つながりにくくなっています'::text, 'ただいま調べています。'::text)$$,
  '未ログインでも、今のお知らせを読める'
);
select throws_ok($$select * from public.site_notices$$, '42501', null, '未ログインでは、お知らせの表は読めない');
reset role;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0c000001-0000-0000-0000-000000000001","role":"authenticated"}', true);
select is((select count(*)::int from public.current_site_notice()), 1, 'ログイン中の利用者も、今のお知らせを読める');
select throws_ok($$select * from public.site_notices$$, '42501', null, '利用者は、お知らせの表（だれが出したか）を読めない');
select throws_ok(
  $$select public.post_site_notice('いたずら', 'いたずら', '0c000001-0000-0000-0000-000000000001')$$,
  '42501', null, '利用者は、お知らせを出せない'
);
reset role;

-- 新しいお知らせを出すと、前のお知らせは終わる（画面に出るのは1つ）
select lives_ok(
  $$select public.post_site_notice('復旧しました', 'ご不便をおかけしました。',
      '0c000009-0000-0000-0000-000000000009')$$,
  '続けて新しいお知らせを出せる'
);
select results_eq(
  $$select title from public.current_site_notice()$$,
  $$values ('復旧しました'::text)$$,
  '画面には新しいお知らせが出る'
);
select is(
  (select count(*)::int from public.site_notices where ended_at is null),
  1,
  '出しているお知らせは、いつも1つ'
);
select ok(
  (select ended_by = '0c000009-0000-0000-0000-000000000009'::uuid from public.site_notices
   where title = 'つながりにくくなっています'),
  '前のお知らせは、出した運営者が終わりにしたと記録される'
);

-- 終わりにすると、画面に出なくなる
update public.site_notices set ended_at = now() where ended_at is null;
select is((select count(*)::int from public.current_site_notice()), 0, '終わりにしたお知らせは出ない');

select throws_ok(
  $$insert into public.site_notices (title, body) values ('', 'x')$$,
  '23514', null, '見出しは空にできない'
);

select * from finish();
rollback;
