-- 位置情報（設計判断 118。docs/location.md）：距離の計算と目安、提案への目安の記録、バッチの対象者、
-- 古い場所の削除、権限（本人は自分の設定だけ読める・マスは本人にも読めない・書けない・距離を問い合わせられない）
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

-- ローカルに E2E などのデータが残っていても結果が変わらないよう、このトランザクションの中だけ片付ける
update public.profiles set status = 'paused' where status = 'active';
delete from public.agent_sessions;
delete from public.blocks;
delete from public.reports;
delete from public.user_locations;

-- 利用者：A（女性、東京）、B（男性、神奈川）、C（男性、東京。位置情報を使わない）
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                        raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000', id::uuid, 'authenticated', 'authenticated', email, '', now(),
       '{"provider":"email","providers":["email"]}', '{}', now(), now()
from (values
  ('a1111111-1111-1111-1111-111111111111', 'loc-a@example.com'),
  ('b2222222-2222-2222-2222-222222222222', 'loc-b@example.com'),
  ('c3333333-3333-3333-3333-333333333333', 'loc-c@example.com')
) as u(id, email);

update public.profiles p
set display_name = v.name, gender = v.gender::public.gender, seeking_gender = v.seeking::public.gender,
    birth_date = v.birth::date, prefecture = v.pref, status = 'active', consented_at = now(),
    terms_version = '2026-11-24', questionnaire_completed_at = now(), age_verified_at = now()
from (values
  ('a1111111-1111-1111-1111-111111111111', 'あおい', 'female', 'male', '1995-04-01', '13'),
  ('b2222222-2222-2222-2222-222222222222', 'いつき', 'male', 'female', '1993-08-15', '14'),
  ('c3333333-3333-3333-3333-333333333333', 'うみ', 'male', 'female', '1990-01-01', '13')
) as v(id, name, gender, seeking, birth, pref)
where p.user_id = v.id::uuid;

select public.create_persona_version(id::uuid, '人物像', '{}', '{}', 'template', '0.1.0')
from (values ('a1111111-1111-1111-1111-111111111111'), ('b2222222-2222-2222-2222-222222222222'),
             ('c3333333-3333-3333-3333-333333333333')) as u(id);

-- -----------------------------------------------------------------------------
-- 距離の計算と目安（packages/shared の location.test.ts、ワーカーの test_location.py と同じ値）
-- -----------------------------------------------------------------------------
select is(public.location_distance_km(1784, 5590, 1784, 5590), 0::double precision, '同じマスは0km');
select is(
  round(public.location_distance_km(1784, 5590, 1773, 5584)::numeric, 6), 27.972293,
  '東京駅と横浜駅のマスは 約28km（マスの中心どうしの大圏距離）'
);
select is(
  round(public.location_distance_km(1784, 5590, 1735, 5419)::numeric, 4), 403.3922,
  '東京駅と大阪駅のマスは 約403km'
);
select is(public.distance_band_of(5), 'within_5km'::public.distance_band, '境目ちょうどは近い方（5km以内）');
select is(public.distance_band_of(5.01), 'within_10km'::public.distance_band, '5kmを超えたら10km以内');
select is(public.distance_band_of(50), 'within_50km'::public.distance_band, '50kmちょうどは50km以内');
select is(public.distance_band_of(50.01), 'over_50km'::public.distance_band, '50kmを超えたら「50kmより遠い」');
select is(public.distance_band_of(null), null::public.distance_band, '距離がなければ目安もない');

-- -----------------------------------------------------------------------------
-- 場所と条件：A は東京駅のマスで「30km以内」、B は横浜駅のマスで条件なし、C は使わない
-- -----------------------------------------------------------------------------
insert into public.user_locations (user_id, cell_lat, cell_lng, max_distance_km) values
  ('a1111111-1111-1111-1111-111111111111', 1784, 5590, 30),
  ('b2222222-2222-2222-2222-222222222222', 1773, 5584, null);

select throws_ok(
  $$ insert into public.user_locations (user_id, cell_lat, cell_lng)
     values ('c3333333-3333-3333-3333-333333333333', 999, 5590) $$,
  '23514', null,
  '日本のまわりの外のマスは入らない'
);
select throws_ok(
  $$ insert into public.user_locations (user_id, cell_lat, cell_lng, max_distance_km)
     values ('c3333333-3333-3333-3333-333333333333', 1784, 5590, 20) $$,
  '23514', null,
  '選べない距離の条件は入らない'
);

select results_eq(
  $$ select user_id, cell_lat, cell_lng, max_distance_km from public.list_matching_candidates()
     where user_id in ('a1111111-1111-1111-1111-111111111111', 'b2222222-2222-2222-2222-222222222222',
                       'c3333333-3333-3333-3333-333333333333')
     order by user_id $$,
  $$ values ('a1111111-1111-1111-1111-111111111111'::uuid, 1784, 5590, 30::smallint),
            ('b2222222-2222-2222-2222-222222222222'::uuid, 1773, 5584, null::smallint),
            ('c3333333-3333-3333-3333-333333333333'::uuid, null::integer, null::integer, null::smallint) $$,
  'バッチの対象者に、マスと距離の条件が付く（使わない人は空）'
);

select is(
  public.distance_band_between('a1111111-1111-1111-1111-111111111111', 'b2222222-2222-2222-2222-222222222222'),
  'within_30km'::public.distance_band,
  '2人とも使っていれば、目安が出る（東京と横浜は30km以内）'
);
select is(
  public.distance_band_between('a1111111-1111-1111-1111-111111111111', 'c3333333-3333-3333-3333-333333333333'),
  null::public.distance_band,
  'どちらかが使っていなければ、目安は出ない'
);

-- -----------------------------------------------------------------------------
-- 古い場所（最後の更新から90日）は使わず、毎晩消す
-- -----------------------------------------------------------------------------
update public.user_locations set updated_at = now() - interval '91 days'
where user_id = 'b2222222-2222-2222-2222-222222222222';
select is(
  (select cell_lat from public.list_matching_candidates()
   where user_id = 'b2222222-2222-2222-2222-222222222222'),
  null::integer,
  '90日より古い場所は、バッチで使わない'
);
select is(
  public.distance_band_between('a1111111-1111-1111-1111-111111111111', 'b2222222-2222-2222-2222-222222222222'),
  null::public.distance_band,
  '90日より古い場所からは、目安を出さない'
);
select is(public.purge_stale_locations(), 1, '90日より古い場所を消す（1件）');
select is(
  (select count(*)::int from public.user_locations
   where user_id = 'b2222222-2222-2222-2222-222222222222'),
  0,
  '消した場所は残らない'
);
select is(public.purge_stale_locations(), 0, '新しい場所は消さない');

insert into public.user_locations (user_id, cell_lat, cell_lng)
values ('b2222222-2222-2222-2222-222222222222', 1773, 5584);

-- -----------------------------------------------------------------------------
-- 提案に目安を残す（会話が終わったときに一度だけ計算する）
-- -----------------------------------------------------------------------------
select is(
  public.create_agent_sessions(jsonb_build_array(
    jsonb_build_object('user_a', 'a1111111-1111-1111-1111-111111111111', 'user_b', 'b2222222-2222-2222-2222-222222222222',
                       'engine_name', 'mock', 'engine_version', '0.1.0', 'run_date', '2026-11-26'),
    jsonb_build_object('user_a', 'a1111111-1111-1111-1111-111111111111', 'user_b', 'c3333333-3333-3333-3333-333333333333',
                       'engine_name', 'mock', 'engine_version', '0.1.0', 'run_date', '2026-11-26')
  )),
  2,
  '会話を2件作る（A と B、A と C）'
);

select is(
  (select count(*)::int from public.agent_sessions s
   cross join lateral public.complete_agent_session(s.id, '[]',
     '[{"side":"a","decision":"ok","score":0.8,"reasons":[]},{"side":"b","decision":"ok","score":0.8,"reasons":[]}]',
     '{}', true, 72)),
  4,
  '2件の会話が終わり、提案が2件ずつできる'
);

select results_eq(
  $$ select user_id, counterpart_id, distance_band from public.proposals order by user_id, counterpart_id $$,
  $$ values ('a1111111-1111-1111-1111-111111111111'::uuid, 'b2222222-2222-2222-2222-222222222222'::uuid,
             'within_30km'::public.distance_band),
            ('a1111111-1111-1111-1111-111111111111'::uuid, 'c3333333-3333-3333-3333-333333333333'::uuid,
             null::public.distance_band),
            ('b2222222-2222-2222-2222-222222222222'::uuid, 'a1111111-1111-1111-1111-111111111111'::uuid,
             'within_30km'::public.distance_band),
            ('c3333333-3333-3333-3333-333333333333'::uuid, 'a1111111-1111-1111-1111-111111111111'::uuid,
             null::public.distance_band) $$,
  '提案の目安は、2人とも使っているときだけ（両者の提案で同じ）'
);

-- -----------------------------------------------------------------------------
-- やめると、場所と条件を消し、過去の提案に出していた距離の目安も消す（C の提案には影響しない）
-- -----------------------------------------------------------------------------
savepoint before_stop;
select public.stop_location_sharing('b2222222-2222-2222-2222-222222222222');
select is(
  (select count(*)::int from public.user_locations where user_id = 'b2222222-2222-2222-2222-222222222222'),
  0,
  'やめた人の場所と条件は消える'
);
select is(
  (select count(*)::int from public.proposals
   where 'b2222222-2222-2222-2222-222222222222' in (user_id, counterpart_id) and distance_band is not null),
  0,
  'やめた人が関わる提案の距離の目安は、両者の分とも消える'
);
select is(
  (select count(*)::int from public.user_locations where user_id = 'a1111111-1111-1111-1111-111111111111'),
  1,
  'ほかの人の場所は消さない'
);
rollback to savepoint before_stop;

-- 退会しても、場所と条件を消し、過去の提案に出していた距離の目安も消す（退会は profiles を匿名にして残すので、
-- 外部キーでは消えない）
savepoint before_withdraw;
select lives_ok(
  $$select * from public.purge_user_data('b2222222-2222-2222-2222-222222222222')$$,
  'B が退会する'
);
select is(
  (select count(*)::int from public.user_locations where user_id = 'b2222222-2222-2222-2222-222222222222'),
  0,
  '退会した人の場所と条件は消える'
);
select is(
  (select count(*)::int from public.proposals
   where 'b2222222-2222-2222-2222-222222222222' in (user_id, counterpart_id) and distance_band is not null),
  0,
  '退会した人が関わる提案の距離の目安は、相手の分も消える'
);
rollback to savepoint before_withdraw;

-- -----------------------------------------------------------------------------
-- 利用者の権限：自分の設定だけ読める。マスは読めない。書けない。距離を問い合わせられない
-- -----------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims to '{"sub":"a1111111-1111-1111-1111-111111111111","role":"authenticated"}';

select results_eq(
  $$ select user_id, max_distance_km from public.user_locations $$,
  $$ values ('a1111111-1111-1111-1111-111111111111'::uuid, 30::smallint) $$,
  '本人は自分の設定（距離の条件など）だけ読める。ほかの人の行は見えない'
);
select throws_ok(
  $$ select cell_lat from public.user_locations $$,
  '42501', null,
  'マス（場所）の列は、本人にも読めない'
);
select throws_ok(
  $$ insert into public.user_locations (user_id, cell_lat, cell_lng)
     values ('a1111111-1111-1111-1111-111111111111', 1784, 5590) $$,
  '42501', null,
  '利用者は場所を直接書けない（API だけが丸めたマスを書く）'
);
select throws_ok(
  $$ update public.user_locations set max_distance_km = 100 $$,
  '42501', null,
  '利用者は設定を直接書き換えられない'
);
select throws_ok(
  $$ delete from public.user_locations $$,
  '42501', null,
  '利用者は直接消せない（やめるときは API が消す）'
);
select throws_ok(
  $$ select public.distance_band_between('a1111111-1111-1111-1111-111111111111',
                                         'b2222222-2222-2222-2222-222222222222') $$,
  '42501', null,
  '利用者は、ほかの人との距離を問い合わせられない（三点測位の対策）'
);
select throws_ok(
  $$ select public.location_distance_km(1784, 5590, 1773, 5584) $$,
  '42501', null,
  '距離の計算の関数も、利用者は呼べない'
);
select throws_ok(
  $$ select public.stop_location_sharing('a1111111-1111-1111-1111-111111111111') $$,
  '42501', null,
  'やめる関数は API（service role）だけが呼ぶ（利用者がほかの人の分を消せない）'
);
select throws_ok(
  $$ select public.purge_stale_locations() $$,
  '42501', null,
  '古い場所の削除は、バッチ（service role）だけ'
);
select throws_ok(
  $$ update public.proposals set distance_band = 'within_5km' $$,
  '42501', null,
  '提案の目安は、利用者が書き換えられない'
);
select is(
  (select distance_band from public.list_my_proposals()
   where counterpart_id = 'b2222222-2222-2222-2222-222222222222'),
  'within_30km'::public.distance_band,
  '自分宛ての提案の一覧に、距離の目安が出る'
);
select is(
  (select distance_band from public.proposals
   where counterpart_id = 'b2222222-2222-2222-2222-222222222222'),
  'within_30km'::public.distance_band,
  '提案の詳細でも、自分宛ての提案の目安を読める'
);

set local role anon;
select throws_ok(
  $$ select user_id from public.user_locations $$,
  '42501', null,
  'ログインしていない人は、位置情報のテーブルを読めない'
);

select * from finish();
rollback;
