-- 料金体系：女性は無料（顔写真が必須）、女性以外はマッチング後のメッセージが有料
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

-- ローカルに E2E などのデータが残っていても結果が変わらないよう、このトランザクションの中だけ外す
update public.profiles set status = 'paused' where status = 'active';
-- 料金のきまりを確かめるため、このトランザクションの中だけ正式公開（料金あり）にする
update public.service_settings set value = '"live"' where key = 'service_phase';

-- 利用者：F（女性）、M（男性）。どちらも年齢確認済みで東京、エージェントあり
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                        raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000', id::uuid, 'authenticated', 'authenticated', email, '', now(),
       '{"provider":"email","providers":["email"]}', '{}', now(), now()
from (values
  ('f0000000-0000-0000-0000-000000000001', 'f@example.com'),
  ('e0000000-0000-0000-0000-000000000002', 'm@example.com')
) as u(id, email);

update public.profiles p
set display_name = v.name, gender = v.gender::public.gender, seeking_gender = v.seeking::public.gender,
    birth_date = '1994-01-01', prefecture = '13', status = 'active', consented_at = now(),
    terms_version = '2026-11-23', questionnaire_completed_at = now(), age_verified_at = now()
from (values
  ('f0000000-0000-0000-0000-000000000001', 'はな', 'female', 'male'),
  ('e0000000-0000-0000-0000-000000000002', 'りく', 'male', 'female')
) as v(id, name, gender, seeking)
where p.user_id = v.id::uuid;

select public.create_persona_version(id::uuid, '人物像', '{}', '{}', 'template', '0.1.0')
from (values ('f0000000-0000-0000-0000-000000000001'), ('e0000000-0000-0000-0000-000000000002')) as u(id);

-- -----------------------------------------------------------------------------
-- 女性は、顔写真が承認されるまでお相手探しの対象にならない
-- -----------------------------------------------------------------------------
select is(
  (select array_agg(display_name order by display_name) from public.list_matching_candidates()),
  array['りく'],
  '承認済みの写真がない女性は、日次バッチの対象にならない（男性は写真がなくても対象）'
);
insert into public.photos (user_id, storage_path, review_status)
values ('f0000000-0000-0000-0000-000000000001', 'f0000000-0000-0000-0000-000000000001/a.jpg', 'pending');
select is(
  (select count(*) from public.list_matching_candidates() where display_name = 'はな'),
  0::bigint,
  '写真が審査中のあいだは、まだ対象にならない'
);
update public.photos set review_status = 'approved'
where user_id = 'f0000000-0000-0000-0000-000000000001';
select is(
  (select count(*) from public.list_matching_candidates() where display_name = 'はな'),
  1::bigint,
  '写真が承認されると、お相手探しの対象になる'
);

-- -----------------------------------------------------------------------------
-- マッチング後のメッセージ：女性は無料、男性は有料会員だけ
-- -----------------------------------------------------------------------------
insert into public.agent_sessions (id, user_a, user_b, engine_name, engine_version, status)
values ('a0000000-0000-0000-0000-000000000001', 'f0000000-0000-0000-0000-000000000001',
        'e0000000-0000-0000-0000-000000000002', 'mock', '0.1.0', 'done');
insert into public.matches (id, user_a, user_b, session_id)
values ('b0000000-0000-0000-0000-000000000001', 'f0000000-0000-0000-0000-000000000001',
        'e0000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001');

set local role authenticated;
set local request.jwt.claims to '{"sub":"f0000000-0000-0000-0000-000000000001","role":"authenticated"}';
select is(public.can_message(), true, '女性は無料でメッセージできる');
select is((select reason from public.messaging_access()), 'female', '女性の権利の理由は female');
select lives_ok(
  $$ insert into public.messages (match_id, sender_id, body)
     values ('b0000000-0000-0000-0000-000000000001', 'f0000000-0000-0000-0000-000000000001', 'はじめまして！') $$,
  '女性は最初のメッセージを送れる'
);
reset role;

set local role authenticated;
set local request.jwt.claims to '{"sub":"e0000000-0000-0000-0000-000000000002","role":"authenticated"}';
select is(public.can_message(), false, '有料会員でない男性は、メッセージの権利がない');
select is((select reason from public.messaging_access()), 'none', '権利がない理由は none');
select is((select count(*) from public.messages), 0::bigint, '有料会員でない男性は、お相手のメッセージを読めない');
select is(
  (select coalesce(last_message, '（本文なし）') || '/' || unread_count::text from public.list_my_matches()),
  '（本文なし）/1',
  'マッチの一覧では、届いたことと未読の数は分かるが、本文は返らない'
);
select is(public.unread_message_count(), 1, '画面下のタブの未読の数も分かる');
select throws_ok(
  $$ insert into public.messages (match_id, sender_id, body)
     values ('b0000000-0000-0000-0000-000000000001', 'e0000000-0000-0000-0000-000000000002', '返信したい') $$,
  '42501', null,
  '有料会員でない男性は、メッセージを送れない'
);
select throws_ok(
  $$ insert into public.subscriptions (user_id, status)
     values ('e0000000-0000-0000-0000-000000000002', 'active') $$,
  '42501', null,
  '利用者は自分で有料会員にはなれない（決済サービスの Webhook だけが書く）'
);
reset role;

-- 決済の Webhook（service role）が有料会員にする
insert into public.subscriptions (user_id, customer_id, subscription_id, status, current_period_end)
values ('e0000000-0000-0000-0000-000000000002', 'cus_test', 'sub_test', 'active', now() + interval '30 days');

set local role authenticated;
set local request.jwt.claims to '{"sub":"e0000000-0000-0000-0000-000000000002","role":"authenticated"}';
select is((select reason from public.messaging_access()), 'subscribed', '有料会員の理由は subscribed');
select is((select count(*) from public.messages), 1::bigint, '有料会員になると、お相手のメッセージを読める');
select is(
  (select last_message from public.list_my_matches()),
  'はじめまして！',
  '有料会員になると、一覧に本文が出る'
);
select lives_ok(
  $$ insert into public.messages (match_id, sender_id, body)
     values ('b0000000-0000-0000-0000-000000000001', 'e0000000-0000-0000-0000-000000000002', 'よろしくお願いします') $$,
  '有料会員になると、返信できる'
);
select is((select count(*) from public.subscriptions), 1::bigint, '本人は自分の有料会員の状態を読める');
reset role;

set local role authenticated;
set local request.jwt.claims to '{"sub":"f0000000-0000-0000-0000-000000000001","role":"authenticated"}';
select is((select count(*) from public.subscriptions), 0::bigint, 'ほかの人の有料会員の状態は読めない');
reset role;

-- 解約すると、お相手のメッセージは読めなくなる（自分が送ったメッセージは読める）
update public.subscriptions set status = 'canceled' where user_id = 'e0000000-0000-0000-0000-000000000002';
set local role authenticated;
set local request.jwt.claims to '{"sub":"e0000000-0000-0000-0000-000000000002","role":"authenticated"}';
select is(public.can_message(), false, '解約すると、メッセージの権利がなくなる');
select is(
  (select array_agg(body) from public.messages),
  array['よろしくお願いします'],
  '解約後も、自分が送ったメッセージだけは読める'
);
reset role;

-- -----------------------------------------------------------------------------
-- 年齢確認の後は、本人は性別を変えられない（女性は無料のため）
-- -----------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims to '{"sub":"e0000000-0000-0000-0000-000000000002","role":"authenticated"}';
select throws_ok(
  $$ update public.profiles set gender = 'female' where user_id = 'e0000000-0000-0000-0000-000000000002' $$,
  '42501', 'gender cannot be changed after age verification',
  '年齢確認の後は、本人は性別を変えられない'
);
select lives_ok(
  $$ update public.profiles set seeking_gender = 'female', display_name = 'りく2'
     where user_id = 'e0000000-0000-0000-0000-000000000002' $$,
  '性別以外（表示名や希望する相手の性別）は変えられる'
);
reset role;

select lives_ok(
  $$ update public.profiles set gender = 'other' where user_id = 'e0000000-0000-0000-0000-000000000002' $$,
  '運営（service role・postgres）は直せる'
);

select * from finish();
rollback;
