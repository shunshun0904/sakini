-- 運営への通知（通報の急増・審査の滞留。同じ通知は1日1回まで）と、公開後に追う指標
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

-- ローカルに残っているデータの影響を受けないよう、このトランザクションの中だけ消す
delete from public.reports;
delete from public.age_verifications;
delete from public.photos;
delete from public.ops_alerts;

-- 提供エリアを東京・神奈川にする（このトランザクションの中だけ）
update public.service_settings set value = '["13", "14"]' where key = 'service_area_prefectures';

-- 指標は、ここでの値からの増え方で確かめる（残っているデータに左右されないように）
create temp table metrics_before on commit drop as select * from public.admin_metrics();

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                        raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000', id::uuid, 'authenticated', 'authenticated', email, '', now(),
       '{"provider":"email","providers":["email"]}', '{}', now(), now()
from (values
  ('0a110001-0000-0000-0000-000000000001', 'ops-1@example.com'),
  ('0a110002-0000-0000-0000-000000000002', 'ops-2@example.com'),
  ('0a110003-0000-0000-0000-000000000003', 'ops-3@example.com'),
  ('0a110004-0000-0000-0000-000000000004', 'ops-4@example.com'),
  ('0a110005-0000-0000-0000-000000000005', 'ops-5@example.com'),
  ('0a110006-0000-0000-0000-000000000006', 'ops-6@example.com'),
  ('0a110007-0000-0000-0000-000000000007', 'ops-7@example.com')
) as u(id, email);

-- 1・2：エリア内で年齢確認済み（利用中）。3：エリア内で手続き中。4：エリア外（待機リスト）。
-- 5：エリア内で年齢確認済みだが利用停止。6・7：審査待ちの人（エリア内で手続き中）
update public.profiles p
set display_name = v.name, status = v.status::public.profile_status, prefecture = v.pref,
    age_verified_at = case when v.verified then now() end
from (values
  ('0a110001-0000-0000-0000-000000000001', 'いち', 'active', '13', true),
  ('0a110002-0000-0000-0000-000000000002', 'に', 'active', '14', true),
  ('0a110003-0000-0000-0000-000000000003', 'さん', 'onboarding', '13', false),
  ('0a110004-0000-0000-0000-000000000004', 'よん', 'waitlisted', '01', false),
  ('0a110005-0000-0000-0000-000000000005', 'ご', 'banned', '13', true),
  ('0a110006-0000-0000-0000-000000000006', 'ろく', 'onboarding', '14', false),
  ('0a110007-0000-0000-0000-000000000007', 'なな', 'onboarding', '14', false)
) as v(id, name, status, pref, verified)
where p.user_id = v.id::uuid;

-- 利用者からは呼べない・読めない
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0a110001-0000-0000-0000-000000000001","role":"authenticated"}', true);
select throws_ok($$select * from public.claim_ops_alerts()$$, '42501', null, '利用者は運営への通知を取り出せない');
select throws_ok(
  $$select public.release_ops_alert('report_spike', now())$$, '42501', null, '利用者は通知の記録を戻せない'
);
select throws_ok($$select * from public.admin_metrics()$$, '42501', null, '利用者は指標を読めない');
select throws_ok($$select * from public.ops_alerts$$, '42501', null, '利用者は通知の記録を読めない');
reset role;

select is((select count(*)::int from public.claim_ops_alerts()), 0, '何もなければ通知しない');

-- 通報の急増：直近24時間で5件以上
insert into public.reports (reporter_id, reported_id, reason, created_at)
select '0a110001-0000-0000-0000-000000000001', '0a110002-0000-0000-0000-000000000002', '急増の確認', now() - interval '1 hour'
from generate_series(1, 4);
insert into public.reports (reporter_id, reported_id, reason, created_at)
values ('0a110002-0000-0000-0000-000000000002', '0a110001-0000-0000-0000-000000000001', '24時間より前', now() - interval '30 hours');
select is((select count(*)::int from public.claim_ops_alerts()), 0, '直近24時間で4件なら、まだ通知しない');

insert into public.reports (reporter_id, reported_id, reason, created_at)
values ('0a110003-0000-0000-0000-000000000003', '0a110002-0000-0000-0000-000000000002', '5件目', now() - interval '2 hours');
select results_eq(
  $$select kind, item_count, threshold, window_hours, notified_at = now() from public.claim_ops_alerts()$$,
  $$values ('report_spike'::text, 5, 5, 24, true)$$,
  '直近24時間で5件になったら通知する（24時間より前の通報は数えない）'
);
select is((select count(*)::int from public.claim_ops_alerts()), 0, '同じ通知は、1日たつまで送り直さない');

-- 審査の滞留：24時間以上待っている年齢確認と写真
insert into public.age_verifications (user_id, document_type, storage_path, created_at)
values ('0a110006-0000-0000-0000-000000000006', 'drivers_license', 'ops-6/doc.jpg', now() - interval '30 hours'),
       ('0a110007-0000-0000-0000-000000000007', 'drivers_license', 'ops-7/doc.jpg', now() - interval '3 hours');
insert into public.photos (id, user_id, storage_path, created_at)
values ('0b070001-0000-0000-0000-000000000001', '0a110003-0000-0000-0000-000000000003',
        '0a110003-0000-0000-0000-000000000003/old.jpg', now() - interval '25 hours'),
       ('0b070002-0000-0000-0000-000000000002', '0a110003-0000-0000-0000-000000000003',
        '0a110003-0000-0000-0000-000000000003/new.jpg', now() - interval '1 hour');
create temp table backlog on commit drop as select * from public.claim_ops_alerts();
select results_eq(
  $$select kind, item_count, age_count, photo_count, oldest_at = now() - interval '30 hours' from backlog$$,
  $$values ('review_backlog'::text, 2, 1, 1, true)$$,
  '24時間以上待っている審査を、年齢確認と写真に分けて知らせる（それより新しいものは数えない）'
);

-- 送れなかったら記録を戻し、次の回にもう一度送る
select lives_ok(
  $$select public.release_ops_alert('review_backlog', (select notified_at from backlog))$$,
  '送れなかった通知の記録を戻せる'
);
select results_eq(
  $$select kind from public.claim_ops_alerts()$$,
  $$values ('review_backlog'::text)$$,
  '記録を戻した通知は、次の回に送る'
);

-- 1日たてば、まだ滞留している審査をもう一度知らせる（通報はもう24時間の外）
select results_eq(
  $$select kind, item_count from public.claim_ops_alerts(now() + interval '25 hours')$$,
  $$values ('review_backlog'::text, 4)$$,
  '1日たっても滞留していれば、もう一度知らせる（その間に24時間を過ぎた審査も数える）'
);

-- 審査が済めば知らせない
update public.age_verifications set status = 'approved', reviewed_at = now() where status = 'pending';
update public.photos set review_status = 'approved', reviewed_at = now() where review_status = 'pending';
select is(
  (select count(*)::int from public.claim_ops_alerts(now() + interval '60 hours')),
  0,
  '審査が済めば、滞留の通知は送らない'
);

-- 基準は service_settings で変えられる
update public.service_settings set value = '3' where key = 'report_spike_threshold';
insert into public.reports (reporter_id, reported_id, reason, created_at)
select '0a110001-0000-0000-0000-000000000001', '0a110003-0000-0000-0000-000000000003', '基準の変更',
       now() + interval '70 hours'
from generate_series(1, 3);
select results_eq(
  $$select kind, item_count, threshold from public.claim_ops_alerts(now() + interval '71 hours')$$,
  $$values ('report_spike'::text, 3, 3)$$,
  '通報の急増の基準を変えると、その件数で知らせる'
);

-- -----------------------------------------------------------------------------
-- 公開後に追う指標
-- -----------------------------------------------------------------------------
insert into public.agent_sessions (id, user_a, user_b, engine_name, engine_version, status, token_usage, created_at)
values
  ('5e5a0001-0000-0000-0000-000000000001', '0a110001-0000-0000-0000-000000000001',
   '0a110002-0000-0000-0000-000000000002', 'mock', 'test', 'done',
   '{"input_tokens": 1000, "output_tokens": 200, "cache_creation_input_tokens": 50, "cache_read_input_tokens": 300}', now()),
  ('5e5a0002-0000-0000-0000-000000000002', '0a110001-0000-0000-0000-000000000001',
   '0a110003-0000-0000-0000-000000000003', 'mock', 'test', 'done',
   '{"input_tokens": 500, "output_tokens": 100}', now() - interval '2 days'),
  ('5e5a0003-0000-0000-0000-000000000003', '0a110002-0000-0000-0000-000000000002',
   '0a110003-0000-0000-0000-000000000003', 'mock', 'test', 'done',
   '{"input_tokens": 9999, "output_tokens": 9999}', now() - interval '40 days');

-- 直近7日の提案：いいね・見送り・回答待ち。10日前の提案は数えない
insert into public.proposals (session_id, user_id, counterpart_id, status, expires_at, created_at)
values
  ('5e5a0001-0000-0000-0000-000000000001', '0a110001-0000-0000-0000-000000000001',
   '0a110002-0000-0000-0000-000000000002', 'accepted', now() + interval '1 day', now()),
  ('5e5a0001-0000-0000-0000-000000000001', '0a110002-0000-0000-0000-000000000002',
   '0a110001-0000-0000-0000-000000000001', 'declined', now() + interval '1 day', now()),
  ('5e5a0002-0000-0000-0000-000000000002', '0a110001-0000-0000-0000-000000000001',
   '0a110003-0000-0000-0000-000000000003', 'pending', now() + interval '1 day', now() - interval '2 days'),
  ('5e5a0003-0000-0000-0000-000000000003', '0a110002-0000-0000-0000-000000000002',
   '0a110003-0000-0000-0000-000000000003', 'accepted', now() - interval '9 days', now() - interval '10 days');

-- 直近7日の本マッチング：2人とも3通以上（往復あり）と、片方が2通（往復なし）。10日前は数えない
insert into public.matches (id, user_a, user_b, session_id, created_at)
values
  ('4a7c0a01-0000-0000-0000-000000000001', '0a110001-0000-0000-0000-000000000001',
   '0a110002-0000-0000-0000-000000000002', '5e5a0001-0000-0000-0000-000000000001', now()),
  ('4a7c0a02-0000-0000-0000-000000000002', '0a110001-0000-0000-0000-000000000001',
   '0a110003-0000-0000-0000-000000000003', '5e5a0002-0000-0000-0000-000000000002', now() - interval '1 day'),
  ('4a7c0a03-0000-0000-0000-000000000003', '0a110002-0000-0000-0000-000000000002',
   '0a110003-0000-0000-0000-000000000003', '5e5a0003-0000-0000-0000-000000000003', now() - interval '10 days');
insert into public.messages (match_id, sender_id, body)
select m.match_id::uuid, m.sender_id::uuid, 'こんにちは'
from (values
  ('4a7c0a01-0000-0000-0000-000000000001', '0a110001-0000-0000-0000-000000000001', 3),
  ('4a7c0a01-0000-0000-0000-000000000001', '0a110002-0000-0000-0000-000000000002', 3),
  ('4a7c0a02-0000-0000-0000-000000000002', '0a110001-0000-0000-0000-000000000001', 3),
  ('4a7c0a02-0000-0000-0000-000000000002', '0a110003-0000-0000-0000-000000000003', 2)
) as m(match_id, sender_id, n)
cross join lateral generate_series(1, m.n);

select results_eq(
  $$select a.area_registered - b.area_registered,
           a.area_verified - b.area_verified,
           a.verified_users - b.verified_users
    from public.admin_metrics() a, metrics_before b$$,
  $$values (5, 2, 2)$$,
  '年齢確認完了率：エリア内の登録者（エリア外・利用停止を除く）のうち、年齢確認が済んだ人。1人あたりの分母は利用中で年齢確認済みの人'
);
select results_eq(
  $$select a.proposals_week - b.proposals_week,
           a.proposals_decided - b.proposals_decided,
           a.proposals_accepted - b.proposals_accepted
    from public.admin_metrics() a, metrics_before b$$,
  $$values (3, 2, 1)$$,
  '提案は直近7日を数え、本人承認率は回答待ちを除いて数える'
);
select results_eq(
  $$select a.matches_week - b.matches_week, a.matches_round_trip - b.matches_round_trip
    from public.admin_metrics() a, metrics_before b$$,
  $$values (2, 1)$$,
  'マッチ数は直近7日、往復率は2人とも3通以上送った本マッチングを数える'
);
select results_eq(
  $$select a.input_tokens_month - b.input_tokens_month,
           a.output_tokens_month - b.output_tokens_month,
           a.cache_write_tokens_month - b.cache_write_tokens_month,
           a.cache_read_tokens_month - b.cache_read_tokens_month
    from public.admin_metrics() a, metrics_before b$$,
  $$values (1500::bigint, 300::bigint, 50::bigint, 300::bigint)$$,
  'LLM費用のトークン数は直近30日の会話を数える'
);

select * from finish();
rollback;
