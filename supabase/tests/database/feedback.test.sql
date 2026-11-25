-- β版の声（設計判断 94）：本人が書けるのはホームのご意見と自分の本マッチングへの一言だけ。
-- 退会の理由は利用者と結び付けない。退会するとご意見と一言を消す
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                        raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000', id::uuid, 'authenticated', 'authenticated', email, '', now(),
       '{"provider":"email","providers":["email"]}', '{}', now(), now()
from (values
  ('7c000001-0000-0000-0000-000000000001', 'feedback-a@example.com'),
  ('7c000002-0000-0000-0000-000000000002', 'feedback-b@example.com'),
  ('7c000003-0000-0000-0000-000000000003', 'feedback-c@example.com')
) as u(id, email);
update public.profiles set status = 'active'
where user_id in (select id from auth.users where email like 'feedback-%@example.com');

insert into public.agent_sessions (id, user_a, user_b, engine_name, engine_version, status)
values ('7c5e0001-0000-0000-0000-000000000001', '7c000001-0000-0000-0000-000000000001',
        '7c000002-0000-0000-0000-000000000002', 'mock', 'test', 'done');
insert into public.matches (id, user_a, user_b, session_id)
values ('7c4c0001-0000-0000-0000-000000000001', '7c000001-0000-0000-0000-000000000001',
        '7c000002-0000-0000-0000-000000000002', '7c5e0001-0000-0000-0000-000000000001');

-- -----------------------------------------------------------------------------
-- 本人が送る：ホームのご意見と、自分の本マッチングへの一言
-- -----------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims to '{"sub":"7c000001-0000-0000-0000-000000000001","role":"authenticated"}';

select lives_ok(
  $$insert into public.feedback (user_id, source, category, body)
    values ('7c000001-0000-0000-0000-000000000001', 'home', 'feature', '週末の夜にも会話してほしい')$$,
  'ホームのご意見を送れる'
);
select lives_ok(
  $$insert into public.feedback (user_id, source, rating, body, match_id)
    values ('7c000001-0000-0000-0000-000000000001', 'after_match', 4, '話題が分かって話しやすかった',
            '7c4c0001-0000-0000-0000-000000000001')$$,
  '自分の本マッチングへの一言を送れる'
);
select throws_ok(
  $$insert into public.feedback (user_id, source, rating, match_id)
    values ('7c000001-0000-0000-0000-000000000001', 'after_match', 2, '7c4c0001-0000-0000-0000-000000000001')$$,
  '23505',
  null,
  '同じ本マッチングへの一言は1回だけ'
);
select throws_ok(
  $$insert into public.feedback (user_id, source, reasons)
    values (null, 'withdrawal', array['price'])$$,
  '42501',
  null,
  '利用者は退会の理由を直接書けない（退会の手続きのサーバーだけ）'
);
select throws_ok(
  $$insert into public.feedback (user_id, source, body)
    values ('7c000001-0000-0000-0000-000000000001', 'contact', 'ご意見です')$$,
  '42501',
  null,
  '利用者は問い合わせのご意見を直接書けない（問い合わせのサーバーだけ）'
);
select throws_ok(
  $$insert into public.feedback (user_id, source, category, body)
    values ('7c000002-0000-0000-0000-000000000002', 'home', 'other', 'なりすまし')$$,
  '42501',
  null,
  'ほかの人の名前でご意見を送れない'
);
select is(
  (select count(*)::int from public.feedback),
  2,
  '本人は、自分のご意見と一言を読める'
);

-- 当事者でない人は、その本マッチングへの一言を送れない
set local request.jwt.claims to '{"sub":"7c000003-0000-0000-0000-000000000003","role":"authenticated"}';
select throws_ok(
  $$insert into public.feedback (user_id, source, rating, match_id)
    values ('7c000003-0000-0000-0000-000000000003', 'after_match', 1, '7c4c0001-0000-0000-0000-000000000001')$$,
  '42501',
  null,
  '当事者でない本マッチングには一言を送れない'
);
select is((select count(*)::int from public.feedback), 0, 'ほかの人のご意見は読めない');
reset role;

set local role anon;
select throws_ok($$select * from public.feedback$$, '42501', null, 'ログインしていない人は読めない');
reset role;

-- -----------------------------------------------------------------------------
-- サーバーが書く：退会の理由は利用者と結び付けない
-- -----------------------------------------------------------------------------
select throws_ok(
  $$insert into public.feedback (user_id, source, reasons)
    values ('7c000001-0000-0000-0000-000000000001', 'withdrawal', array['price'])$$,
  '23514',
  null,
  '退会の理由に利用者を結び付けられない'
);
select lives_ok(
  $$insert into public.feedback (source, reasons, body) values ('withdrawal', array['price', 'other'], '高い')$$,
  '退会の理由は、利用者なしで残す'
);

-- -----------------------------------------------------------------------------
-- 退会：ご意見と一言を消す（退会の理由は残る）
-- -----------------------------------------------------------------------------
select public.purge_user_data('7c000001-0000-0000-0000-000000000001');
select is(
  (select count(*)::int from public.feedback where user_id = '7c000001-0000-0000-0000-000000000001'),
  0,
  '退会すると、本人のご意見と一言を消す'
);
select is(
  (select count(*)::int from public.feedback where source = 'withdrawal' and body = '高い'),
  1,
  '退会の理由は残る'
);

select * from finish();
rollback;
