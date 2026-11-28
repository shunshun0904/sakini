-- 研究・分析への協力（設計判断 147）：既定はオンで、本人だけが切り替えられること。切り替えた日時はトリガーで入り、
-- 本人は書けないこと。研究・分析に使ってよい利用者（private.research_participants）の条件と、利用者がその一覧を
-- 読めないこと
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

-- 利用者：A〜F（どれも、研究・分析への利用を書いた版の規約に同意した、利用中の人から始める）
--   A：協力オン（このあと本人がオフにして、運営がオンに戻す）／B：協力オフ／C：前の版（2026-11-29）に同意したまま／
--   D：利用停止／E：審査用アカウント／F：登録の途中
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                        raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000', id::uuid, 'authenticated', 'authenticated', email, '', now(),
       '{"provider":"email","providers":["email"]}', '{}', now(), now()
from (values
  ('ad000000-0000-0000-0000-00000000000a', 'research-a@example.com'),
  ('ad000000-0000-0000-0000-00000000000b', 'research-b@example.com'),
  ('ad000000-0000-0000-0000-00000000000c', 'research-c@example.com'),
  ('ad000000-0000-0000-0000-00000000000d', 'research-d@example.com'),
  ('ad000000-0000-0000-0000-00000000000e', 'research-e@example.com'),
  ('ad000000-0000-0000-0000-00000000000f', 'research-f@example.com')
) as u(id, email);

update public.profiles p
set display_name = 'けんきゅう', status = v.status::public.profile_status, consented_at = now(),
    terms_version = v.version
from (values
  ('ad000000-0000-0000-0000-00000000000a', 'active', '2026-11-30'),
  ('ad000000-0000-0000-0000-00000000000b', 'active', '2026-11-30'),
  ('ad000000-0000-0000-0000-00000000000c', 'active', '2026-11-29'),
  ('ad000000-0000-0000-0000-00000000000d', 'banned', '2026-11-30'),
  ('ad000000-0000-0000-0000-00000000000e', 'active', '2026-11-30'),
  ('ad000000-0000-0000-0000-00000000000f', 'onboarding', '2026-11-30')
) as v(id, status, version)
where p.user_id = v.id::uuid;
update public.profiles set research_participation = false
where user_id = 'ad000000-0000-0000-0000-00000000000b';
insert into public.review_accounts (user_id, role)
values ('ad000000-0000-0000-0000-00000000000e', 'reviewer');

select is(
  (select research_participation from public.profiles where user_id = 'ad000000-0000-0000-0000-00000000000a'),
  true, '研究・分析への協力は、既定でオン');
select is(
  (select research_participation_changed_at from public.profiles
   where user_id = 'ad000000-0000-0000-0000-00000000000a'),
  null, '切り替えるまで、切り替えた日時は空');
select isnt(
  (select research_participation_changed_at from public.profiles
   where user_id = 'ad000000-0000-0000-0000-00000000000b'),
  null, 'オフにすると、切り替えた日時が入る');

select set_eq(
  $$ select user_id from private.research_participants() where user_id::text like 'ad000000-%' $$,
  $$ values ('ad000000-0000-0000-0000-00000000000a'::uuid), ('ad000000-0000-0000-0000-00000000000f'::uuid) $$,
  '研究に使ってよいのは、協力がオン・新しい版に同意・利用中（登録の途中を含む）・審査用でない人だけ');

-- 本人（A）として
set local role authenticated;
set local request.jwt.claims to '{"sub":"ad000000-0000-0000-0000-00000000000a","role":"authenticated"}';

update public.profiles set research_participation = false
where user_id = 'ad000000-0000-0000-0000-00000000000a';
select is(
  (select research_participation from public.profiles where user_id = 'ad000000-0000-0000-0000-00000000000a'),
  false, '本人は、研究・分析への協力をオフにできる');
select isnt(
  (select research_participation_changed_at from public.profiles
   where user_id = 'ad000000-0000-0000-0000-00000000000a'),
  null, '本人が切り替えても、切り替えた日時が入る');

-- ほかの人の行は見えないので、変わらない（下で運営として確かめる）
update public.profiles set research_participation = true
where user_id = 'ad000000-0000-0000-0000-00000000000b';

select throws_ok(
  $$ update public.profiles set research_participation_changed_at = null
     where user_id = 'ad000000-0000-0000-0000-00000000000a' $$,
  '42501', null, '切り替えた日時は、本人が書けない');
select throws_ok(
  $$ select * from private.research_participants() $$,
  '42501', null, '利用者は、研究に使ってよい人の一覧を読めない');

reset role;

select is(
  (select research_participation from public.profiles where user_id = 'ad000000-0000-0000-0000-00000000000b'),
  false, 'ほかの人の研究・分析への協力は、変えられない');
select ok(
  not exists (select 1 from private.research_participants()
              where user_id = 'ad000000-0000-0000-0000-00000000000a'),
  'オフにした人は、研究に使ってよい人から外れる');

-- 同じ値で更新しても、切り替えた日時は変わらない。違う値にしたときだけ入る
update public.profiles set research_participation_changed_at = '2026-01-01 00:00:00+09'
where user_id = 'ad000000-0000-0000-0000-00000000000a';
update public.profiles set research_participation = false
where user_id = 'ad000000-0000-0000-0000-00000000000a';
select is(
  (select research_participation_changed_at from public.profiles
   where user_id = 'ad000000-0000-0000-0000-00000000000a'),
  '2026-01-01 00:00:00+09'::timestamptz, '同じ値で更新しても、切り替えた日時は変わらない');
update public.profiles set research_participation = true
where user_id = 'ad000000-0000-0000-0000-00000000000a';
select isnt(
  (select research_participation_changed_at from public.profiles
   where user_id = 'ad000000-0000-0000-0000-00000000000a'),
  '2026-01-01 00:00:00+09'::timestamptz, 'オンに戻すと、切り替えた日時が新しくなる');
select ok(
  exists (select 1 from private.research_participants()
          where user_id = 'ad000000-0000-0000-0000-00000000000a'),
  'オンに戻した人は、研究に使ってよい人に戻る');

-- 前の版に同意した人も、新しい版に同意し直せば入る
update public.profiles set terms_version = '2026-11-30'
where user_id = 'ad000000-0000-0000-0000-00000000000c';
select ok(
  exists (select 1 from private.research_participants()
          where user_id = 'ad000000-0000-0000-0000-00000000000c'),
  '新しい版に同意し直した人は、研究に使ってよい人に入る');

select * from finish();
rollback;
