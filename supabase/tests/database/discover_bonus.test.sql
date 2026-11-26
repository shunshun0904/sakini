-- さがすの1日の人数とログインボーナス（設計判断 123）：無料は1日3人。その日に初めて開くとボーナスが1人分たまり
-- （7人分まで）、1日の人数を使い切ったあとに使う。さがすを使えない人には付けない。表は直接読み書きできない。
-- 退会で消える
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

-- ローカルに E2E などのデータが残っていても結果が変わらないよう、このトランザクションの中だけ片付ける
update public.profiles set status = 'paused' where status = 'active';
delete from public.agent_sessions;
delete from public.blocks;
delete from public.reports;
delete from public.picks;
delete from public.discover_lists;
delete from public.discover_bonuses;

-- 利用者：A（女性、東京、男性を希望）と、一覧に出る男性 B1〜B6、さがすに出ていない C、お休み中の D
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                        raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000', id::uuid, 'authenticated', 'authenticated', email, '', now(),
       '{"provider":"email","providers":["email"]}', '{}', now(), now()
from (values
  ('b1000000-0000-0000-0000-000000000001', 'bonus-a@example.com'),
  ('b2000000-0000-0000-0000-000000000001', 'bonus-b1@example.com'),
  ('b2000000-0000-0000-0000-000000000002', 'bonus-b2@example.com'),
  ('b2000000-0000-0000-0000-000000000003', 'bonus-b3@example.com'),
  ('b2000000-0000-0000-0000-000000000004', 'bonus-b4@example.com'),
  ('b2000000-0000-0000-0000-000000000005', 'bonus-b5@example.com'),
  ('b2000000-0000-0000-0000-000000000006', 'bonus-b6@example.com'),
  ('b3000000-0000-0000-0000-000000000001', 'bonus-c@example.com'),
  ('b4000000-0000-0000-0000-000000000001', 'bonus-d@example.com')
) as u(id, email);

update public.profiles p
set display_name = v.name, gender = v.gender::public.gender, seeking_gender = v.seeking::public.gender,
    birth_date = '1992-01-01', prefecture = '13', status = 'active', consented_at = now(),
    terms_version = '2026-11-24', questionnaire_completed_at = now(), age_verified_at = now()
from (values
  ('b1000000-0000-0000-0000-000000000001', 'あん', 'female', 'male'),
  ('b2000000-0000-0000-0000-000000000001', 'いお', 'male', 'female'),
  ('b2000000-0000-0000-0000-000000000002', 'うた', 'male', 'female'),
  ('b2000000-0000-0000-0000-000000000003', 'えま', 'male', 'female'),
  ('b2000000-0000-0000-0000-000000000004', 'おみ', 'male', 'female'),
  ('b2000000-0000-0000-0000-000000000005', 'かな', 'male', 'female'),
  ('b2000000-0000-0000-0000-000000000006', 'きよ', 'male', 'female'),
  ('b3000000-0000-0000-0000-000000000001', 'くる', 'female', 'male'),
  ('b4000000-0000-0000-0000-000000000001', 'けん', 'male', 'female')
) as v(id, name, gender, seeking)
where p.user_id = v.id::uuid;

select public.create_persona_version(u.id::uuid, '人物像', '{}', '{}', 'template', '0.1.0')
from (values ('b1000000-0000-0000-0000-000000000001'), ('b2000000-0000-0000-0000-000000000001'),
             ('b2000000-0000-0000-0000-000000000002'), ('b2000000-0000-0000-0000-000000000003'),
             ('b2000000-0000-0000-0000-000000000004'), ('b2000000-0000-0000-0000-000000000005'),
             ('b2000000-0000-0000-0000-000000000006'), ('b3000000-0000-0000-0000-000000000001'),
             ('b4000000-0000-0000-0000-000000000001')) as u(id);

update public.profiles set discoverable = false where user_id = 'b3000000-0000-0000-0000-000000000001';
update public.profiles set status = 'paused' where user_id = 'b4000000-0000-0000-0000-000000000001';

insert into public.discover_lists (user_id, candidate_ids, computed_on)
values ('b1000000-0000-0000-0000-000000000001',
        array['b2000000-0000-0000-0000-000000000001', 'b2000000-0000-0000-0000-000000000002',
              'b2000000-0000-0000-0000-000000000003', 'b2000000-0000-0000-0000-000000000004',
              'b2000000-0000-0000-0000-000000000005', 'b2000000-0000-0000-0000-000000000006']::uuid[],
        current_date);

-- -----------------------------------------------------------------------------
-- 無料の人数とボーナスの量
-- -----------------------------------------------------------------------------
select results_eq(
  $$ select daily_picks, daily_bonus_picks, max_bonus_picks from public.plan_limits where plan = 'free' $$,
  $$ values (3, 1, 7) $$,
  '無料は1日3人。ログインボーナスは1日1人分で、7人分までたまる'
);

-- -----------------------------------------------------------------------------
-- ログインボーナスを付ける
-- -----------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims to '{"sub":"b1000000-0000-0000-0000-000000000001","role":"authenticated"}';

select throws_ok($$ select * from public.discover_bonuses $$, '42501', null,
                 'ボーナスの表は直接読めない');
select throws_ok(
  $$ insert into public.discover_bonuses (user_id, balance, granted_on)
     values ('b1000000-0000-0000-0000-000000000001', 7, current_date) $$,
  '42501', null,
  'ボーナスの表は直接書けない（自分で増やせない）'
);

select results_eq(
  $$ select granted, bonus_picks, max_bonus_picks from public.claim_discover_bonus() $$,
  $$ values (true, 1, 7) $$,
  'その日に初めて開くと、ボーナスが1人分たまる'
);
select results_eq(
  $$ select granted, bonus_picks, max_bonus_picks from public.claim_discover_bonus() $$,
  $$ values (false, 1, 7) $$,
  '同じ日に何度開いても、1回だけ'
);
select results_eq(
  $$ select daily_picks, picks_today, bonus_picks, max_bonus_picks from public.discover_status() $$,
  $$ values (3, 0, 1, 7) $$,
  '本人の状態に、1日の人数とボーナスの残り・上限が出る'
);

-- 次の日（最後に付けた日を前の日にする）
reset role;
update public.discover_bonuses set granted_on = granted_on - 1
where user_id = 'b1000000-0000-0000-0000-000000000001';
set local role authenticated;
select results_eq(
  $$ select granted, bonus_picks from public.claim_discover_bonus() $$,
  $$ values (true, 2) $$,
  '次の日に開くと、もう1人分たまる'
);

-- 上限（7人分）までたまっているとき
reset role;
update public.discover_bonuses set balance = 7, granted_on = granted_on - 1
where user_id = 'b1000000-0000-0000-0000-000000000001';
set local role authenticated;
select results_eq(
  $$ select granted, bonus_picks from public.claim_discover_bonus() $$,
  $$ values (false, 7) $$,
  '7人分たまっていれば、それ以上は増えない'
);
reset role;
select is(
  (select granted_on from public.discover_bonuses where user_id = 'b1000000-0000-0000-0000-000000000001'),
  (now() at time zone 'Asia/Tokyo')::date,
  '上限でも、その日の分は受け取ったことにする'
);

-- さがすを使えない人には付けない
set local role authenticated;
set local request.jwt.claims to '{"sub":"b3000000-0000-0000-0000-000000000001","role":"authenticated"}';
select results_eq(
  $$ select granted, bonus_picks, max_bonus_picks from public.claim_discover_bonus() $$,
  $$ values (false, 0, 7) $$,
  'さがすに出ていない人には付けない'
);
set local request.jwt.claims to '{"sub":"b4000000-0000-0000-0000-000000000001","role":"authenticated"}';
select results_eq(
  $$ select granted, bonus_picks from public.claim_discover_bonus() $$,
  $$ values (false, 0) $$,
  'お休み中の人には付けない'
);
reset role;
select is(
  (select count(*)::int from public.discover_bonuses
   where user_id in ('b3000000-0000-0000-0000-000000000001', 'b4000000-0000-0000-0000-000000000001')),
  0,
  '付けなかった人の記録は作らない（あとで使えるようになったら、その日のうちに受け取れる）'
);

-- -----------------------------------------------------------------------------
-- 選ぶ：1日の3人を使い切ったら、ボーナスを使う
-- -----------------------------------------------------------------------------
update public.discover_bonuses set balance = 2 where user_id = 'b1000000-0000-0000-0000-000000000001';
set local role authenticated;
set local request.jwt.claims to '{"sub":"b1000000-0000-0000-0000-000000000001","role":"authenticated"}';

select results_eq(
  $$ select picks_left, bonus_picks from public.create_pick('b2000000-0000-0000-0000-000000000001') $$,
  $$ values (2, 2) $$,
  '1人目：今日の残りが減り、ボーナスは使わない'
);
select results_eq(
  $$ select picks_left, bonus_picks from public.create_pick('b2000000-0000-0000-0000-000000000002') $$,
  $$ values (1, 2) $$,
  '2人目'
);
select results_eq(
  $$ select picks_left, bonus_picks from public.create_pick('b2000000-0000-0000-0000-000000000003') $$,
  $$ values (0, 2) $$,
  '3人目で、今日の分を使い切る'
);
select results_eq(
  $$ select picks_left, bonus_picks from public.create_pick('b2000000-0000-0000-0000-000000000004') $$,
  $$ values (0, 1) $$,
  '4人目は、ボーナスを1人分使う'
);
select results_eq(
  $$ select picks_left, bonus_picks from public.create_pick('b2000000-0000-0000-0000-000000000005') $$,
  $$ values (0, 0) $$,
  '5人目で、ボーナスも使い切る'
);
select throws_ok(
  $$ select * from public.create_pick('b2000000-0000-0000-0000-000000000006') $$,
  '54000', null,
  '今日の分もボーナスもなければ、選べない'
);
select results_eq(
  $$ select picks_today, bonus_picks from public.discover_status() $$,
  $$ values (5, 0) $$,
  '今日選んだ人数は、ボーナスで選んだ分も数える'
);

-- 次の日は、また3人から（ボーナスは使い切ったまま）
reset role;
update public.picks set created_at = created_at - interval '1 day'
where picker_id = 'b1000000-0000-0000-0000-000000000001';
set local role authenticated;
select results_eq(
  $$ select picks_left, bonus_picks from public.create_pick('b2000000-0000-0000-0000-000000000006') $$,
  $$ values (2, 0) $$,
  '次の日は、今日の分（3人）から使う'
);

-- ログインしていない人は呼べない
reset role;
set local role anon;
select throws_ok($$ select * from public.claim_discover_bonus() $$, '42501', null,
                 'ログインしていない人はボーナスを受け取れない');
reset role;

-- -----------------------------------------------------------------------------
-- 退会：ボーナスの残りも消える
-- -----------------------------------------------------------------------------
update public.discover_bonuses set balance = 3 where user_id = 'b1000000-0000-0000-0000-000000000001';
select ok(
  (select count(*) from public.purge_user_data('b1000000-0000-0000-0000-000000000001')) >= 0,
  '退会の処理が終わる'
);
select is(
  (select count(*)::int from public.discover_bonuses where user_id = 'b1000000-0000-0000-0000-000000000001'),
  0,
  '退会した人のボーナスの残りは消える'
);

select * from finish();
rollback;
