-- ブロックと非表示（設計判断 181）：さがすの一覧に出ている人のブロックと通報、ブロックした人の一覧と解除、
-- さがすで非表示（自分の一覧だけから消す。相手の一覧と毎晩のAIマッチングは変えない）、退会で消えること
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
delete from public.discover_hides;

-- 利用者：A（女性、男性を希望）と、男性の B・C・H・M・P・E・K
--   B・H：A の一覧に出る（A も B・H の一覧に出る）／C：さがすに出ていない（一覧の候補にはある）／
--   M：A と本マッチング中／P：A との提案が返事待ち／E：A をブロックした／K：あとで A の一覧に足す
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                        raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000', id::uuid, 'authenticated', 'authenticated', email, '', now(),
       '{"provider":"email","providers":["email"]}', '{}', now(), now()
from (values
  ('bb100000-0000-0000-0000-000000000001', 'block-a@example.com'),
  ('bb200000-0000-0000-0000-000000000002', 'block-b@example.com'),
  ('bb300000-0000-0000-0000-000000000003', 'block-c@example.com'),
  ('bb400000-0000-0000-0000-000000000004', 'block-h@example.com'),
  ('bb500000-0000-0000-0000-000000000005', 'block-m@example.com'),
  ('bb600000-0000-0000-0000-000000000006', 'block-p@example.com'),
  ('bb700000-0000-0000-0000-000000000007', 'block-e@example.com'),
  ('bb800000-0000-0000-0000-000000000008', 'block-k@example.com')
) as u(id, email);

update public.profiles p
set display_name = v.name, gender = v.gender::public.gender, seeking_gender = v.seeking::public.gender,
    birth_date = '1993-01-01', prefecture = '13', status = 'active', consented_at = now(),
    terms_version = '2026-11-24', questionnaire_completed_at = now(), age_verified_at = now()
from (values
  ('bb100000-0000-0000-0000-000000000001', 'あおい', 'female', 'male'),
  ('bb200000-0000-0000-0000-000000000002', 'いつき', 'male', 'female'),
  ('bb300000-0000-0000-0000-000000000003', 'うみ', 'male', 'female'),
  ('bb400000-0000-0000-0000-000000000004', 'はる', 'male', 'female'),
  ('bb500000-0000-0000-0000-000000000005', 'みなと', 'male', 'female'),
  ('bb600000-0000-0000-0000-000000000006', 'ひなた', 'male', 'female'),
  ('bb700000-0000-0000-0000-000000000007', 'えいじ', 'male', 'female'),
  ('bb800000-0000-0000-0000-000000000008', 'かい', 'male', 'female')
) as v(id, name, gender, seeking)
where p.user_id = v.id::uuid;

select public.create_persona_version(u.id::uuid, '人物像', '{}', '{}', 'template', '0.1.0')
from (values ('bb100000-0000-0000-0000-000000000001'), ('bb200000-0000-0000-0000-000000000002'),
             ('bb300000-0000-0000-0000-000000000003'), ('bb400000-0000-0000-0000-000000000004'),
             ('bb500000-0000-0000-0000-000000000005'), ('bb600000-0000-0000-0000-000000000006'),
             ('bb700000-0000-0000-0000-000000000007'), ('bb800000-0000-0000-0000-000000000008')) as u(id);

update public.profiles set discoverable = false where user_id = 'bb300000-0000-0000-0000-000000000003';
insert into public.blocks (blocker_id, blocked_id)
values ('bb700000-0000-0000-0000-000000000007', 'bb100000-0000-0000-0000-000000000001');

-- M とは本マッチング中、P とは提案が返事待ち
insert into public.agent_sessions (id, user_a, user_b, engine_name, engine_version, status, run_date)
values ('bb5e0000-0000-0000-0000-000000000005', 'bb100000-0000-0000-0000-000000000001',
        'bb500000-0000-0000-0000-000000000005', 'mock', '0.1.0', 'done', current_date),
       ('bb6e0000-0000-0000-0000-000000000006', 'bb100000-0000-0000-0000-000000000001',
        'bb600000-0000-0000-0000-000000000006', 'mock', '0.1.0', 'done', current_date);
insert into public.proposals (session_id, user_id, counterpart_id, status, expires_at)
values ('bb5e0000-0000-0000-0000-000000000005', 'bb100000-0000-0000-0000-000000000001',
        'bb500000-0000-0000-0000-000000000005', 'accepted', now() + interval '72 hours'),
       ('bb5e0000-0000-0000-0000-000000000005', 'bb500000-0000-0000-0000-000000000005',
        'bb100000-0000-0000-0000-000000000001', 'accepted', now() + interval '72 hours'),
       ('bb6e0000-0000-0000-0000-000000000006', 'bb100000-0000-0000-0000-000000000001',
        'bb600000-0000-0000-0000-000000000006', 'pending', now() + interval '72 hours'),
       ('bb6e0000-0000-0000-0000-000000000006', 'bb600000-0000-0000-0000-000000000006',
        'bb100000-0000-0000-0000-000000000001', 'pending', now() + interval '72 hours');
insert into public.matches (id, user_a, user_b, session_id)
values ('bb5a0000-0000-0000-0000-000000000005', 'bb100000-0000-0000-0000-000000000001',
        'bb500000-0000-0000-0000-000000000005', 'bb5e0000-0000-0000-0000-000000000005');

-- さがすの一覧の候補：A は H・B・C・E、B と H は A
insert into public.discover_lists (user_id, candidate_ids, computed_on)
values ('bb100000-0000-0000-0000-000000000001',
        array['bb400000-0000-0000-0000-000000000004', 'bb200000-0000-0000-0000-000000000002',
              'bb300000-0000-0000-0000-000000000003', 'bb700000-0000-0000-0000-000000000007']::uuid[],
        current_date),
       ('bb200000-0000-0000-0000-000000000002',
        array['bb100000-0000-0000-0000-000000000001']::uuid[], current_date),
       ('bb400000-0000-0000-0000-000000000004',
        array['bb100000-0000-0000-0000-000000000001']::uuid[], current_date);

-- -----------------------------------------------------------------------------
-- さがすの一覧に出ている人の通報（A として）
-- -----------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims to '{"sub":"bb100000-0000-0000-0000-000000000001","role":"authenticated"}';

select results_eq(
  $$ select user_id from public.search_discover() $$,
  $$ values ('bb400000-0000-0000-0000-000000000004'::uuid), ('bb200000-0000-0000-0000-000000000002'::uuid) $$,
  '前提：A の一覧には H と B が出る（C はさがすに出ていない。E は A をブロックした）'
);
select is(public.discover_shows('bb200000-0000-0000-0000-000000000002'), true,
          '自分のさがすの一覧に、その人が今出ているかが分かる');
select is(public.discover_shows('bb300000-0000-0000-0000-000000000003'), false,
          '一覧の候補にあっても、さがすに出ていない人は「出ていない」');

select lives_ok(
  $$ insert into public.reports (reporter_id, reported_id, category, reason)
     values ('bb100000-0000-0000-0000-000000000001', 'bb200000-0000-0000-0000-000000000002',
             'harassment', '知り合いでした') $$,
  'さがすの一覧に出ている人を通報できる'
);
select throws_ok(
  $$ insert into public.reports (reporter_id, reported_id, category)
     values ('bb100000-0000-0000-0000-000000000001', 'bb300000-0000-0000-0000-000000000003', 'harassment') $$,
  '42501', null,
  '一覧に出ていない、関わりのない人は通報できない'
);
select throws_ok(
  $$ insert into public.reports (reporter_id, reported_id, match_id, category)
     values ('bb100000-0000-0000-0000-000000000001', 'bb200000-0000-0000-0000-000000000002',
             'bb5a0000-0000-0000-0000-000000000005', 'harassment') $$,
  '42501', null,
  'さがすの一覧の人を通報するとき、ほかの人とのマッチは付けられない（運営が読むメッセージの範囲を限る）'
);
select lives_ok(
  $$ insert into public.reports (reporter_id, reported_id, match_id, category)
     values ('bb100000-0000-0000-0000-000000000001', 'bb500000-0000-0000-0000-000000000005',
             'bb5a0000-0000-0000-0000-000000000005', 'harassment') $$,
  '本マッチングのお相手は、これまでどおり通報できる'
);

-- -----------------------------------------------------------------------------
-- さがすで非表示（A として）
-- -----------------------------------------------------------------------------
select lives_ok($$ select public.hide_discover_user('bb200000-0000-0000-0000-000000000002') $$,
                'さがすの一覧に出ている人を非表示にできる');
select results_eq(
  $$ select user_id from public.search_discover() $$,
  $$ values ('bb400000-0000-0000-0000-000000000004'::uuid) $$,
  '非表示にした人は、自分の一覧に出ない'
);
select results_eq(
  $$ select user_id, display_name, hidden_at is not null from public.list_my_discover_hides() $$,
  $$ values ('bb200000-0000-0000-0000-000000000002'::uuid, 'いつき', true) $$,
  '非表示にした人の一覧（ニックネームと日時）'
);
select lives_ok($$ select public.hide_discover_user('bb200000-0000-0000-0000-000000000002') $$,
                'もう非表示にした人をもう一度非表示にしても、そのまま終わる');
select throws_ok($$ select public.hide_discover_user('bb300000-0000-0000-0000-000000000003') $$,
                 'P0002', null, '一覧に出ていない人は非表示にできない');
select throws_ok($$ select * from public.create_pick('bb200000-0000-0000-0000-000000000002') $$,
                 'P0002', null, '非表示にした人は選べない');
select is(public.discover_shows('bb200000-0000-0000-0000-000000000002'), false,
          '非表示にした人は、一覧に出ていない扱い');
select throws_ok($$ select * from public.discover_hides $$, '42501', null,
                 '非表示の記録は直接読めない');
select throws_ok(
  $$ insert into public.discover_hides (user_id, hidden_user_id)
     values ('bb100000-0000-0000-0000-000000000001', 'bb300000-0000-0000-0000-000000000003') $$,
  '42501', null,
  '非表示の記録は直接書けない（一覧に出ていない人を記録できないように）'
);

-- 非表示にされた B からは、何も変わらない
set local request.jwt.claims to '{"sub":"bb200000-0000-0000-0000-000000000002","role":"authenticated"}';
select results_eq(
  $$ select user_id from public.search_discover() $$,
  $$ values ('bb100000-0000-0000-0000-000000000001'::uuid) $$,
  '非表示は片方だけ：非表示にされた人の一覧には、非表示にした人がこれまでどおり出る'
);
select is_empty($$ select * from public.list_my_discover_hides() $$,
                '非表示にされたことは、相手には分からない');
reset role;

select is(
  (select count(*)::int from public.list_excluded_pairs()
   where user_x = 'bb100000-0000-0000-0000-000000000001' and user_y = 'bb200000-0000-0000-0000-000000000002'),
  0,
  '非表示は、毎晩のAIマッチングの除外に入れない（AIマッチングのお相手にはなりうる）'
);

set local role authenticated;
set local request.jwt.claims to '{"sub":"bb100000-0000-0000-0000-000000000001","role":"authenticated"}';
select lives_ok($$ select public.unhide_discover_user('bb200000-0000-0000-0000-000000000002') $$,
                '非表示をやめられる');
select results_eq(
  $$ select user_id from public.search_discover() $$,
  $$ values ('bb400000-0000-0000-0000-000000000004'::uuid), ('bb200000-0000-0000-0000-000000000002'::uuid) $$,
  '表示に戻すと、また一覧に出る'
);
select is_empty($$ select * from public.list_my_discover_hides() $$, '戻した人は、非表示の一覧から消える');
select lives_ok($$ select public.unhide_discover_user('bb200000-0000-0000-0000-000000000002') $$,
                'もう戻した人をもう一度戻しても、そのまま終わる');

-- -----------------------------------------------------------------------------
-- さがすの一覧からブロック（A として）
-- -----------------------------------------------------------------------------
select lives_ok($$ select public.block_user('bb400000-0000-0000-0000-000000000004') $$,
                'さがすの一覧に出ている人をブロックできる');
select results_eq(
  $$ select user_id from public.search_discover() $$,
  $$ values ('bb200000-0000-0000-0000-000000000002'::uuid) $$,
  'ブロックした人は、一覧に出ない'
);
select results_eq(
  $$ select user_id, display_name, blocked_at is not null from public.list_my_blocks() $$,
  $$ values ('bb400000-0000-0000-0000-000000000004'::uuid, 'はる', true) $$,
  'ブロックした人の一覧（ニックネームと日時）'
);
select throws_ok($$ select public.block_user('bb300000-0000-0000-0000-000000000003') $$,
                 'P0002', null, '一覧に出ていない、関わりのない人はブロックできない');

-- ブロックされた H からは、A が消える（お互いのさがすに出ない）が、ブロックされたことは分からない
set local request.jwt.claims to '{"sub":"bb400000-0000-0000-0000-000000000004","role":"authenticated"}';
select is_empty($$ select * from public.search_discover() $$,
                'ブロックされた人の一覧からも、ブロックした人が消える');
select is_empty($$ select * from public.list_my_blocks() $$, 'ブロックされたことは、相手には分からない');

-- 非表示にした人は一覧に出ないが、ブロックに替えられる（知り合いと気づいたとき）
set local request.jwt.claims to '{"sub":"bb100000-0000-0000-0000-000000000001","role":"authenticated"}';
select public.hide_discover_user('bb200000-0000-0000-0000-000000000002');
select lives_ok($$ select public.block_user('bb200000-0000-0000-0000-000000000002') $$,
                'さがすで非表示にした人も、ブロックできる');
select is_empty($$ select * from public.list_my_discover_hides() $$,
                'ブロックすると、非表示の一覧からは消える（ブロックの一覧だけに出る）');
select set_eq(
  $$ select user_id from public.list_my_blocks() $$,
  $$ values ('bb200000-0000-0000-0000-000000000002'::uuid), ('bb400000-0000-0000-0000-000000000004'::uuid) $$,
  'ブロックした人が、ブロックの一覧に並ぶ'
);

-- -----------------------------------------------------------------------------
-- ブロックの解除（A として）
-- -----------------------------------------------------------------------------
select lives_ok($$ select public.unblock_user('bb400000-0000-0000-0000-000000000004') $$,
                'ブロックを解除できる');
select results_eq(
  $$ select user_id from public.list_my_blocks() $$,
  $$ values ('bb200000-0000-0000-0000-000000000002'::uuid) $$,
  '解除した人は、ブロックの一覧から消える'
);
select results_eq(
  $$ select user_id from public.search_discover() $$,
  $$ values ('bb400000-0000-0000-0000-000000000004'::uuid) $$,
  '解除すると、さがすの一覧にまた出る（その夜の一覧の候補に入っていれば）'
);
select lives_ok($$ select public.unblock_user('bb400000-0000-0000-0000-000000000004') $$,
                'もう解除した人をもう一度解除しても、そのまま終わる');
select lives_ok($$ select public.unblock_user('bb700000-0000-0000-0000-000000000007') $$,
                '相手からのブロックを解除しようとしても、何も起きない');
reset role;
select is(
  (select count(*)::int from public.blocks
   where blocker_id = 'bb700000-0000-0000-0000-000000000007' and blocked_id = 'bb100000-0000-0000-0000-000000000001'),
  1,
  '相手からのブロックは、相手が解除しない限り残る'
);

-- 本マッチング・提案のお相手：ブロックで終えたものは、解除しても戻らない
set local role authenticated;
set local request.jwt.claims to '{"sub":"bb100000-0000-0000-0000-000000000001","role":"authenticated"}';
select lives_ok($$ select public.block_user('bb500000-0000-0000-0000-000000000005') $$,
                '本マッチングのお相手は、これまでどおりブロックできる');
select lives_ok($$ select public.block_user('bb600000-0000-0000-0000-000000000006') $$,
                '提案のお相手は、これまでどおりブロックできる');
select is_empty(
  $$ select * from public.list_my_matches() where counterpart_id = 'bb500000-0000-0000-0000-000000000005' $$,
  'ブロックしたお相手とのやり取りは、メッセージの一覧に出ない'
);
select is_empty(
  $$ select * from public.list_my_proposals() where counterpart_id = 'bb600000-0000-0000-0000-000000000006' $$,
  'ブロックしたお相手の提案は、提案の一覧に出ない'
);
select public.unblock_user('bb500000-0000-0000-0000-000000000005');
select public.unblock_user('bb600000-0000-0000-0000-000000000006');
select results_eq(
  $$ select status::text from public.list_my_matches()
     where counterpart_id = 'bb500000-0000-0000-0000-000000000005' $$,
  $$ values ('closed') $$,
  '解除しても、終えた本マッチングは戻らない（終わったやり取りとして一覧に出る）'
);
select results_eq(
  $$ select status::text from public.list_my_proposals()
     where counterpart_id = 'bb600000-0000-0000-0000-000000000006' $$,
  $$ values ('expired') $$,
  '解除しても、期限切れにした提案は戻らない'
);
reset role;
select is(
  (select status::text from public.proposals
   where user_id = 'bb600000-0000-0000-0000-000000000006' and counterpart_id = 'bb100000-0000-0000-0000-000000000001'),
  'expired',
  'お相手の側の提案も、期限切れのまま'
);

-- 18歳未満の疑いで通報すると、通報された人はさがすから外れる。それでも通報と一緒にブロックできる
update public.discover_lists
set candidate_ids = candidate_ids || 'bb800000-0000-0000-0000-000000000008'::uuid
where user_id = 'bb100000-0000-0000-0000-000000000001';
set local role authenticated;
set local request.jwt.claims to '{"sub":"bb100000-0000-0000-0000-000000000001","role":"authenticated"}';
select lives_ok(
  $$ insert into public.reports (reporter_id, reported_id, category)
     values ('bb100000-0000-0000-0000-000000000001', 'bb800000-0000-0000-0000-000000000008', 'minor') $$,
  'さがすの一覧に出ている人を、18歳未満の疑いで通報できる'
);
select is(public.discover_shows('bb800000-0000-0000-0000-000000000008'), false,
          '前提：18歳未満の疑いで通報された人は、さがすの一覧から外れる');
select lives_ok($$ select public.block_user('bb800000-0000-0000-0000-000000000008') $$,
                '通報した人は、一覧から外れたあとでもブロックできる（通報と一緒にブロックするとき）');
reset role;

-- -----------------------------------------------------------------------------
-- ログインしていない人
-- -----------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims to '{"role":"authenticated"}';
select throws_ok($$ select public.hide_discover_user('bb400000-0000-0000-0000-000000000004') $$,
                 '42501', null, '利用者が分からなければ、非表示にできない');
select throws_ok($$ select public.unhide_discover_user('bb400000-0000-0000-0000-000000000004') $$,
                 '42501', null, '利用者が分からなければ、表示に戻せない');
select throws_ok($$ select public.unblock_user('bb200000-0000-0000-0000-000000000002') $$,
                 '42501', null, '利用者が分からなければ、解除できない');
select is_empty($$ select * from public.list_my_blocks() $$, '利用者が分からなければ、一覧は空');

set local role anon;
select throws_ok($$ select * from public.list_my_blocks() $$, '42501', null,
                 'ログインしていない人は、ブロックの一覧を呼べない');
select throws_ok($$ select * from public.list_my_discover_hides() $$, '42501', null,
                 'ログインしていない人は、非表示の一覧を呼べない');
select throws_ok($$ select public.hide_discover_user('bb400000-0000-0000-0000-000000000004') $$,
                 '42501', null, 'ログインしていない人は、非表示にできない');
select throws_ok($$ select public.discover_shows('bb400000-0000-0000-0000-000000000004') $$,
                 '42501', null, 'ログインしていない人は、一覧に出ているかを確かめられない');
reset role;

-- -----------------------------------------------------------------------------
-- 退会：非表示にした・された記録を消し、退会した人はブロックの一覧に出さない
-- -----------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims to '{"sub":"bb100000-0000-0000-0000-000000000001","role":"authenticated"}';
select public.hide_discover_user('bb400000-0000-0000-0000-000000000004');
set local request.jwt.claims to '{"sub":"bb400000-0000-0000-0000-000000000004","role":"authenticated"}';
select public.hide_discover_user('bb100000-0000-0000-0000-000000000001');
reset role;
select is(
  (select count(*)::int from public.discover_hides
   where 'bb400000-0000-0000-0000-000000000004' in (user_id, hidden_user_id)),
  2,
  '前提：H が非表示にした記録と、非表示にされた記録がある'
);
select * from public.purge_user_data('bb400000-0000-0000-0000-000000000004');
select is(
  (select count(*)::int from public.discover_hides
   where 'bb400000-0000-0000-0000-000000000004' in (user_id, hidden_user_id)),
  0,
  '退会すると、非表示にした・された記録が消える'
);

select * from public.purge_user_data('bb200000-0000-0000-0000-000000000002');
set local role authenticated;
set local request.jwt.claims to '{"sub":"bb100000-0000-0000-0000-000000000001","role":"authenticated"}';
select results_eq(
  $$ select user_id from public.list_my_blocks() $$,
  $$ values ('bb800000-0000-0000-0000-000000000008'::uuid) $$,
  '退会した人（B）は、ブロックの一覧に出ない'
);
reset role;

select * from finish();
rollback;
