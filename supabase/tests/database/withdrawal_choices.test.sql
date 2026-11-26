-- 退会の手前で選ばれたもの（設計判断 125）：利用者と結び付けない・書けるのはサーバーだけ・決まった3つの値だけ
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

select has_table('public', 'withdrawal_choices', '退会の手前で選ばれたものの表がある');
select hasnt_column('public', 'withdrawal_choices', 'user_id', '利用者と結び付ける列を持たない');
select ok(
  (select relrowsecurity from pg_class where oid = 'public.withdrawal_choices'::regclass),
  'RLS が有効'
);

-- サーバー（service role）は、お休み・有料会員だけやめる・退会するの3つを書ける
set local role service_role;
select lives_ok(
  $$ insert into public.withdrawal_choices (choice) values ('pause'), ('end_membership'), ('withdraw') $$,
  'サーバーは選ばれたものを書ける'
);
select throws_ok(
  $$ insert into public.withdrawal_choices (choice) values ('stay') $$,
  '23514', null,
  '決まった3つのほかの値は書けない'
);
select is(
  (select count(*) from public.withdrawal_choices where created_at > now() - interval '1 minute'),
  3::bigint,
  'サーバーは数を読める（運営の画面「利用者の声」で数える）'
);
reset role;

-- 利用者は、読むことも書くこともできない（誰が選んだかを残さず、数をふくらませられないように）
set local role authenticated;
set local request.jwt.claims to '{"sub":"f1000000-0000-0000-0000-000000000001","role":"authenticated"}';
select throws_ok($$ select * from public.withdrawal_choices $$, '42501', null, '利用者は読めない');
select throws_ok(
  $$ insert into public.withdrawal_choices (choice) values ('pause') $$,
  '42501', null,
  '利用者は書けない（書くのはサーバーの API だけ）'
);
reset role;

set local role anon;
select throws_ok($$ select * from public.withdrawal_choices $$, '42501', null, 'ログインしていない人は読めない');
select throws_ok(
  $$ insert into public.withdrawal_choices (choice) values ('withdraw') $$,
  '42501', null,
  'ログインしていない人は書けない'
);
reset role;

select * from finish();
rollback;
