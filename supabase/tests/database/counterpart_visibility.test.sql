-- お相手の写真とプロフィールを見せる範囲と、審査した写真の守り（設計判断 236）
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

-- 手元に残ったデータの影響を受けないよう、このトランザクションの中だけ消す（最後に rollback する）
delete from public.agent_sessions;
delete from public.blocks;
delete from public.photo_thumbnails;

-- 利用者：A（見る側）、B（見られる側）、C（関係のない人）
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                        raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000', id::uuid, 'authenticated', 'authenticated', email, '', now(),
       '{"provider":"email","providers":["email"]}', '{}', now(), now()
from (values
  ('a2360000-0000-0000-0000-000000000001', 'visible-a@example.com'),
  ('b2360000-0000-0000-0000-000000000002', 'visible-b@example.com'),
  ('c2360000-0000-0000-0000-000000000003', 'visible-c@example.com')
) as u(id, email);
update public.profiles p
set display_name = v.name, gender = v.gender::public.gender, seeking_gender = v.seeking::public.gender,
    birth_date = '1993-08-15', prefecture = '14', status = 'active', consented_at = now(),
    terms_version = '2026-11-23', questionnaire_completed_at = now(), age_verified_at = now()
from (values
  ('a2360000-0000-0000-0000-000000000001', 'ひより', 'female', 'male'),
  ('b2360000-0000-0000-0000-000000000002', 'みなと', 'male', 'female'),
  ('c2360000-0000-0000-0000-000000000003', 'あおい', 'female', 'male')
) as v(id, name, gender, seeking)
where p.user_id = v.id::uuid;
select public.create_persona_version('b2360000-0000-0000-0000-000000000002', 'みなとの人物像', '{}',
                                     '{"interests": ["登山"], "values": {"life_priorities": ["family", "work"], "marriage_intent": "undecided"}}', 'template', '0.1.0');
insert into public.photos (user_id, storage_path, review_status) values
  ('b2360000-0000-0000-0000-000000000002', 'b2360000-0000-0000-0000-000000000002/ok.jpg', 'approved'),
  ('b2360000-0000-0000-0000-000000000002', 'b2360000-0000-0000-0000-000000000002/wait.jpg', 'pending');
insert into public.photo_thumbnails (photo_id, data_url)
select id, 'data:image/jpeg;base64,AAAA' from public.photos
where user_id = 'b2360000-0000-0000-0000-000000000002';
insert into storage.objects (bucket_id, name, owner) values
  ('photos', 'b2360000-0000-0000-0000-000000000002/ok.jpg', 'b2360000-0000-0000-0000-000000000002'),
  ('photos', 'b2360000-0000-0000-0000-000000000002/wait.jpg', 'b2360000-0000-0000-0000-000000000002'),
  ('photos', 'b2360000-0000-0000-0000-000000000002/loose.jpg', 'b2360000-0000-0000-0000-000000000002');

insert into public.agent_sessions (id, user_a, user_b, engine_name, engine_version, run_date, status)
values ('d2360000-0000-0000-0000-000000000004', 'a2360000-0000-0000-0000-000000000001',
        'b2360000-0000-0000-0000-000000000002', 'mock', '0.1.0', '2026-12-22', 'done');
insert into public.proposals (id, session_id, user_id, counterpart_id, status, expires_at) values
  ('e2360000-0000-0000-0000-000000000005', 'd2360000-0000-0000-0000-000000000004',
   'a2360000-0000-0000-0000-000000000001', 'b2360000-0000-0000-0000-000000000002', 'pending', now() + interval '3 days'),
  ('e2360000-0000-0000-0000-000000000006', 'd2360000-0000-0000-0000-000000000004',
   'b2360000-0000-0000-0000-000000000002', 'a2360000-0000-0000-0000-000000000001', 'pending', now() + interval '3 days');

update public.proposals set distance_band = (enum_range(null::public.distance_band))[1];

-- その人として見たときに、B の何が見えるか：写真の登録・画像・詳細・一覧
create function pg_temp.seen(p_viewer uuid) returns text language plpgsql as $$
declare
  v text;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_viewer, 'role', 'authenticated')::text, true);
  set local role authenticated;
  select concat_ws(' ',
    'photos=' || (select count(*) from public.photos where user_id = 'b2360000-0000-0000-0000-000000000002'),
    'objects=' || (select count(*) from storage.objects
                   where bucket_id = 'photos' and name like 'b2360000-0000-0000-0000-000000000002/%'),
    'thumbs=' || (select count(*) from public.photo_thumbnails),
    'detail=' || coalesce((
      select concat_ws('/', c.display_name, coalesce(c.age::text, '-'), coalesce(c.prefecture, '-'),
                       coalesce(c.persona_text, '-'), cardinality(c.interests),
                       array_to_string(c.priorities, '+'), coalesce(c.marriage_intent, '-'))
      from public.get_proposal_counterpart('e2360000-0000-0000-0000-000000000005') c), 'none'),
    'list=' || coalesce((
      select concat_ws('/', l.counterpart_name, coalesce(l.counterpart_age::text, '-'),
                       coalesce(l.counterpart_prefecture, '-'), cardinality(l.counterpart_interests),
                       coalesce(l.distance_band::text, '-'))
      from public.list_my_proposals() l where l.proposal_id = 'e2360000-0000-0000-0000-000000000005'), 'none'))
  into v;
  reset role;
  return v;
end $$;
create temporary table expected as
select 'photos=1 objects=1 thumbs=1 detail=みなと/' || a || '/14/みなとの人物像/1/family+work/undecided list=みなと/' || a || '/14/1/' || (enum_range(null::public.distance_band))[1] as shown,
       'photos=0 objects=0 thumbs=0 detail=みなと/-/-/-/0//- list=みなと/-/-/0/-'::text as hidden
from (select extract(year from age((now() at time zone 'Asia/Tokyo')::date, '1993-08-15'::date))::int as a) x;

-- -----------------------------------------------------------------------------
-- 見える範囲
-- -----------------------------------------------------------------------------
select is(pg_temp.seen('a2360000-0000-0000-0000-000000000001'), (select shown from expected),
  '返事を待っている提案のお相手は、承認済みの写真とプロフィールが見える（審査待ちの写真は見えない）');
select is(pg_temp.seen('c2360000-0000-0000-0000-000000000003'), 'photos=0 objects=0 thumbs=0 detail=none list=none',
  '関係のない人には見えない');

update public.proposals set opens_at = now() + interval '1 hour';
select is(pg_temp.seen('a2360000-0000-0000-0000-000000000001'), 'photos=0 objects=0 thumbs=0 detail=none list=none',
  'まだ始まっていない AIマッチングのお相手は見えない');
update public.proposals set opens_at = null;

update public.proposals set status = 'accepted';
insert into public.matches (id, user_a, user_b, session_id)
values ('f2360000-0000-0000-0000-000000000007', 'a2360000-0000-0000-0000-000000000001',
        'b2360000-0000-0000-0000-000000000002', 'd2360000-0000-0000-0000-000000000004');
select is(pg_temp.seen('a2360000-0000-0000-0000-000000000001'), (select shown from expected),
  '本マッチングしている間は見える');

savepoint ended;
update public.matches set status = 'closed', closed_at = now();
select is(pg_temp.seen('a2360000-0000-0000-0000-000000000001'), (select hidden from expected),
  '本マッチングを終えると、いいねした提案が残っていても見えなくなる（名前だけ残る）');
rollback to savepoint ended;

-- B が A をブロックする（本マッチングのあと）
savepoint blocked;
select set_config('request.jwt.claims', '{"sub":"b2360000-0000-0000-0000-000000000002","role":"authenticated"}', true);
set local role authenticated;
select lives_ok($$ select public.block_user('a2360000-0000-0000-0000-000000000001') $$, 'B は A をブロックできる');
reset role;
select is(pg_temp.seen('a2360000-0000-0000-0000-000000000001'), (select hidden from expected),
  'ブロックされた側からは見えなくなる（終了したときと同じ見え方で、ブロックとは分からない）');
rollback to savepoint blocked;

-- 本マッチングがまだない「いいね済み」でブロックされたとき（提案は accepted のまま残る）
savepoint blocked_before_match;
delete from public.matches;
insert into public.blocks (blocker_id, blocked_id)
values ('b2360000-0000-0000-0000-000000000002', 'a2360000-0000-0000-0000-000000000001');
select is(pg_temp.seen('a2360000-0000-0000-0000-000000000001'), (select hidden from expected),
  'いいねしたあと、本マッチングの前にブロックされても見えなくなる');
rollback to savepoint blocked_before_match;

savepoint blocker;
insert into public.blocks (blocker_id, blocked_id)
values ('a2360000-0000-0000-0000-000000000001', 'b2360000-0000-0000-0000-000000000002');
select matches(pg_temp.seen('a2360000-0000-0000-0000-000000000001'), '^photos=0 objects=0 thumbs=0 .* list=none$',
  'ブロックした側からも、写真は見えず、一覧にも出ない');
rollback to savepoint blocker;

savepoint expired;
delete from public.matches;
update public.proposals set status = 'expired';
select is(pg_temp.seen('a2360000-0000-0000-0000-000000000001'), (select hidden from expected),
  '期限切れの提案も同じ見え方になる（ブロックされたことを、表示の違いから見分けられない）');
rollback to savepoint expired;

-- -----------------------------------------------------------------------------
-- 利用停止：止められた人からも、お相手からも見えない。ログインも切れる
-- -----------------------------------------------------------------------------
savepoint suspended;
insert into auth.sessions (id, user_id, created_at, updated_at) values
  (gen_random_uuid(), 'a2360000-0000-0000-0000-000000000001', now(), now()),
  (gen_random_uuid(), 'a2360000-0000-0000-0000-000000000001', now(), now()),
  (gen_random_uuid(), 'b2360000-0000-0000-0000-000000000002', now(), now());
select lives_ok($$ select public.suspend_user('a2360000-0000-0000-0000-000000000001') $$, 'A を利用停止にする');
select is(
  (select string_agg(user_id::text, ',') from auth.sessions
   where user_id in ('a2360000-0000-0000-0000-000000000001', 'b2360000-0000-0000-0000-000000000002')),
  'b2360000-0000-0000-0000-000000000002',
  '利用停止にした人のログインは、すべての端末で切れる（ほかの人のログインは残る）');
select is(pg_temp.seen('a2360000-0000-0000-0000-000000000001'), (select hidden from expected),
  '利用停止にした人からは、お相手の写真とプロフィールが見えなくなる');
rollback to savepoint suspended;

savepoint counterpart_suspended;
update public.profiles set status = 'banned' where user_id = 'b2360000-0000-0000-0000-000000000002';
select is(pg_temp.seen('a2360000-0000-0000-0000-000000000001'), (select hidden from expected),
  '利用停止になったお相手の写真とプロフィールも見えなくなる');
rollback to savepoint counterpart_suspended;

-- 見てよいかを調べる関数は、名前を指定して直接は呼べない（ブロックされたかを調べられないように）
set local role authenticated;
select throws_ok(
  $$ select private.can_view_counterpart('a2360000-0000-0000-0000-000000000001', 'b2360000-0000-0000-0000-000000000002') $$,
  '42501', null, '見てよいかを調べる関数は、利用者が直接呼べない');
reset role;

-- -----------------------------------------------------------------------------
-- 審査した写真の守り：登録がある間は、本人も画像を消せず、同じ場所に置けない
-- -----------------------------------------------------------------------------
-- Storage を通さずに消せるようにする設定（Storage のサーバーが消すときと同じ）
select set_config('storage.allow_delete_query', 'true', true);
select set_config('request.jwt.claims', '{"sub":"b2360000-0000-0000-0000-000000000002","role":"authenticated"}', true);
set local role authenticated;
delete from storage.objects where name like 'b2360000-0000-0000-0000-000000000002/%';
select is(
  (select array_agg(split_part(name, '/', 2) order by name) from storage.objects
   where name like 'b2360000-0000-0000-0000-000000000002/%'),
  array['ok.jpg', 'wait.jpg'],
  '承認済みと審査待ちの写真の画像は、本人も消せない（登録していない画像は消せる）');
reset role;

delete from storage.objects where name = 'b2360000-0000-0000-0000-000000000002/ok.jpg';
set local role authenticated;
select throws_ok(
  $$ insert into storage.objects (bucket_id, name, owner)
     values ('photos', 'b2360000-0000-0000-0000-000000000002/ok.jpg', 'b2360000-0000-0000-0000-000000000002') $$,
  '42501', null, '承認済みの写真と同じ場所には、別の画像を置けない');
select lives_ok(
  $$ insert into storage.objects (bucket_id, name, owner)
     values ('photos', 'b2360000-0000-0000-0000-000000000002/new.jpg', 'b2360000-0000-0000-0000-000000000002') $$,
  '新しい場所には、これまでどおり置ける');

delete from public.photos where storage_path = 'b2360000-0000-0000-0000-000000000002/wait.jpg';
delete from storage.objects where name = 'b2360000-0000-0000-0000-000000000002/wait.jpg';
select is(
  (select count(*) from storage.objects where name = 'b2360000-0000-0000-0000-000000000002/wait.jpg'),
  0::bigint,
  '写真の登録を消したあとは、画像も消せる（画面とアプリの消し方）');
reset role;

-- -----------------------------------------------------------------------------
-- 自分の写真の1枚目を選ぶ（設計判断 243）
-- -----------------------------------------------------------------------------
savepoint first_photo;
insert into public.photos (id, user_id, storage_path, sort_order) values
  ('aa430000-0000-0000-0000-000000000001', 'b2360000-0000-0000-0000-000000000002', 'b2360000-0000-0000-0000-000000000002/second.jpg', 1),
  ('aa430000-0000-0000-0000-000000000002', 'b2360000-0000-0000-0000-000000000002', 'b2360000-0000-0000-0000-000000000002/third.jpg', 5),
  ('aa430000-0000-0000-0000-000000000003', 'a2360000-0000-0000-0000-000000000001', 'a2360000-0000-0000-0000-000000000001/a.jpg', 3);
set local role authenticated;
select lives_ok($$ select public.set_first_photo('aa430000-0000-0000-0000-000000000002') $$, '自分の写真を1枚目にできる');
select is(
  (select string_agg(split_part(storage_path, '/', 2) || sort_order, ' ' order by sort_order) from public.photos
   where user_id = 'b2360000-0000-0000-0000-000000000002'),
  'third.jpg0 ok.jpg1 second.jpg2',
  '選んだ写真が先頭になり、残りは元の順のまま並ぶ');
select throws_ok(
  $$ select public.set_first_photo('aa430000-0000-0000-0000-000000000003') $$,
  'P0002', null, 'ほかの人の写真は選べない');
reset role;
select is(
  (select sort_order from public.photos where id = 'aa430000-0000-0000-0000-000000000003'), 3::smallint,
  'ほかの人の写真の並びは変わらない');
select set_config('request.jwt.claims', '{"role":"anon"}', true);
set local role anon;
select throws_ok(
  $$ select public.set_first_photo('aa430000-0000-0000-0000-000000000002') $$,
  '42501', null, 'ログインしていない人は使えない');
reset role;
rollback to savepoint first_photo;

-- -----------------------------------------------------------------------------
-- 顔写真の小さな写し：見える範囲は写真と同じ（上の thumbs）。利用者は書けず、承認を外す・消すと消える
-- -----------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"b2360000-0000-0000-0000-000000000002","role":"authenticated"}', true);
set local role authenticated;
select is((select count(*) from public.photo_thumbnails), 1::bigint, '本人は、自分の写真の写しが見える');
select throws_ok(
  $$ update public.photo_thumbnails set data_url = 'data:image/jpeg;base64,BBBB' $$,
  '42501', null, '本人も、審査した写真の写しを差し替えられない');
select throws_ok(
  $$ delete from public.photo_thumbnails $$, '42501', null, '利用者は写しを消せない（写真を消すと一緒に消える）');
reset role;
update public.photos set review_status = 'rejected'
where storage_path = 'b2360000-0000-0000-0000-000000000002/ok.jpg';
select is((select count(*) from public.photo_thumbnails), 0::bigint, '承認を外すと、写しも消える');

select * from finish();
rollback;
