-- 知り合いを避ける（設計判断 207）：本人だけが登録・一覧・削除でき、符号は誰にも読めないこと、
-- 同じ符号を登録した組が日次バッチの外す組（list_excluded_pairs）に入ること、5つまで・同じ符号は1つ、退会で消えること
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

-- ローカルに E2E などのデータが残っていても結果が変わらないよう、このトランザクションの中だけ片付ける
delete from public.blocks;
delete from public.agent_sessions;
delete from private.acquaintance_keys;

-- 利用者：A（女性）と、男性の B・C、利用停止の X
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                        raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000', id::uuid, 'authenticated', 'authenticated', email, '', now(),
       '{"provider":"email","providers":["email"]}', '{}', now(), now()
from (values
  ('ac100000-0000-0000-0000-000000000001', 'acq-a@example.com'),
  ('ac200000-0000-0000-0000-000000000002', 'acq-b@example.com'),
  ('ac300000-0000-0000-0000-000000000003', 'acq-c@example.com'),
  ('ac900000-0000-0000-0000-000000000009', 'acq-x@example.com')
) as u(id, email);

update public.profiles p
set gender = v.gender::public.gender, seeking_gender = v.seeking::public.gender, status = v.status::public.profile_status
from (values
  ('ac100000-0000-0000-0000-000000000001', 'female', 'male', 'active'),
  ('ac200000-0000-0000-0000-000000000002', 'male', 'female', 'active'),
  ('ac300000-0000-0000-0000-000000000003', 'male', 'female', 'onboarding'),
  ('ac900000-0000-0000-0000-000000000009', 'male', 'female', 'banned')
) as v(id, gender, seeking, status)
where p.user_id = v.id::uuid;

select is(
  (select max_count || '/' || window_seconds from private.rate_limit_rules where name = 'acquaintance'),
  '10/604800',
  '登録の回数制限は1週間に10回まで'
);

-- -----------------------------------------------------------------------------
-- ログインしていない人は、どの関数も呼べない
-- -----------------------------------------------------------------------------
set local role anon;
select throws_ok($$ select public.add_acquaintance_key('workplace', repeat('a', 64)) $$, '42501', null,
                 'ログインしていない人は登録できない');
select throws_ok($$ select * from public.list_my_acquaintance_keys() $$, '42501', null,
                 'ログインしていない人は一覧を読めない');
reset role;

-- -----------------------------------------------------------------------------
-- A：登録する
-- -----------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims to '{"sub":"ac100000-0000-0000-0000-000000000001","role":"authenticated"}';

select isnt(public.add_acquaintance_key('workplace', repeat('a', 64)), null, 'A は会社・団体の名前を登録できる');
select results_eq(
  $$ select kind from public.list_my_acquaintance_keys() $$,
  $$ values ('workplace'::text) $$,
  'A の一覧には、登録した種類が出る'
);
select is(
  (select proargnames::text from pg_proc
   where proname = 'list_my_acquaintance_keys' and pronamespace = 'public'::regnamespace),
  '{id,kind,created_at}',
  '一覧は符号を返さない（ID・種類・登録した日だけ）'
);
select throws_ok($$ select public.add_acquaintance_key('school', repeat('a', 64)) $$, '23505', null,
                 '同じ符号は2つ登録できない（種類が違っても）');
select throws_ok($$ select public.add_acquaintance_key('club', repeat('c', 64)) $$, '22023', null,
                 '種類は会社・団体と学校だけ');
select throws_ok($$ select public.add_acquaintance_key('school', 'not-a-key') $$, '22023', null,
                 '符号の形でないものは登録できない');
select throws_ok($$ select public.add_acquaintance_key('school', upper(repeat('c', 64))) $$, '22023', null,
                 '符号は小文字の16進だけ');
select throws_ok($$ select * from private.acquaintance_keys $$, '42501', null,
                 '利用者は符号の表を直接読めない');

-- 5つまで
select lives_ok($$ select public.add_acquaintance_key('school', repeat('1', 64)) $$, '2つ目');
select lives_ok($$ select public.add_acquaintance_key('school', repeat('2', 64)) $$, '3つ目');
select lives_ok($$ select public.add_acquaintance_key('workplace', repeat('3', 64)) $$, '4つ目');
select lives_ok($$ select public.add_acquaintance_key('workplace', repeat('4', 64)) $$, '5つ目');
select throws_ok($$ select public.add_acquaintance_key('workplace', repeat('5', 64)) $$, '54000', null,
                 '6つ目は登録できない（あわせて5つまで）');
select is((select count(*)::int from public.list_my_acquaintance_keys()), 5, 'A の一覧は5つ');

-- -----------------------------------------------------------------------------
-- B：A と同じ符号を学校として登録する。C は B と別の符号だけ
-- -----------------------------------------------------------------------------
reset role;
create temp table acq_a_entry on commit drop as
  select id from private.acquaintance_keys
  where user_id = 'ac100000-0000-0000-0000-000000000001' and key_hash = repeat('1', 64);
grant select on acq_a_entry to authenticated;

set local role authenticated;
set local request.jwt.claims to '{"sub":"ac200000-0000-0000-0000-000000000002","role":"authenticated"}';
select lives_ok($$ select public.add_acquaintance_key('school', repeat('a', 64)) $$,
                'B は A と同じ符号を登録できる（相手が登録しているかは分からない）');
select is((select count(*)::int from public.list_my_acquaintance_keys()), 1,
          'B の一覧には、B の登録だけが出る');
select is(
  public.delete_acquaintance_key((select id from acq_a_entry)),
  false,
  'B は A の登録を消せない'
);

set local request.jwt.claims to '{"sub":"ac300000-0000-0000-0000-000000000003","role":"authenticated"}';
select lives_ok($$ select public.add_acquaintance_key('workplace', repeat('d', 64)) $$,
                '登録の途中（年齢確認の前など）の人も登録できる（お相手に出る前に登録しておける）');

set local request.jwt.claims to '{"sub":"ac900000-0000-0000-0000-000000000009","role":"authenticated"}';
select throws_ok($$ select public.add_acquaintance_key('workplace', repeat('a', 64)) $$, 'P0002', null,
                 '利用停止の人は登録できない');
reset role;

select is(
  (select count(*)::int from private.acquaintance_keys where user_id = 'ac100000-0000-0000-0000-000000000001'),
  5,
  'B が消そうとしても、A の登録は残っている'
);

-- -----------------------------------------------------------------------------
-- 日次バッチの外す組（service role の関数）
-- -----------------------------------------------------------------------------
select results_eq(
  $$ select user_x, user_y from public.list_excluded_pairs() order by 1, 2 $$,
  $$ values ('ac100000-0000-0000-0000-000000000001'::uuid, 'ac200000-0000-0000-0000-000000000002'::uuid) $$,
  '同じ符号を登録した A と B は、日次バッチの外す組に入る（種類が違っても）。C は入らない'
);
select ok(
  not has_function_privilege('authenticated', 'public.list_excluded_pairs()', 'execute'),
  'ログインした人は、外す組を読めない（誰が同じ名前を登録したか分からない）'
);
select ok(
  not has_table_privilege('authenticated', 'private.acquaintance_keys', 'SELECT, INSERT, UPDATE, DELETE'),
  'ログインした人は、符号の表を読み書きできない'
);

-- B が消すと、外れなくなる
set local role authenticated;
set local request.jwt.claims to '{"sub":"ac200000-0000-0000-0000-000000000002","role":"authenticated"}';
select is(
  public.delete_acquaintance_key((select id from public.list_my_acquaintance_keys() limit 1)),
  true,
  'B は自分の登録を消せる'
);
select is((select count(*)::int from public.list_my_acquaintance_keys()), 0, 'B の一覧は空');
reset role;
select is((select count(*)::int from public.list_excluded_pairs()), 0, '消したら、A と B は外す組に入らない');

-- -----------------------------------------------------------------------------
-- 退会で消える（退会は profiles の状態を deleted にする）
-- -----------------------------------------------------------------------------
update public.profiles set status = 'deleted' where user_id = 'ac100000-0000-0000-0000-000000000001';
select is(
  (select count(*)::int from private.acquaintance_keys where user_id = 'ac100000-0000-0000-0000-000000000001'),
  0,
  '退会すると、A の登録は消える'
);
select is(
  (select count(*)::int from private.acquaintance_keys where user_id = 'ac300000-0000-0000-0000-000000000003'),
  1,
  'ほかの人の登録は残る'
);

select * from finish();
rollback;
