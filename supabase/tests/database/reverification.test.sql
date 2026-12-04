-- 本人確認のやり直し（設計判断 83）：運営が頼むと、やり直しが承認されるまで日次バッチから外れ、
-- メッセージを送れなくなる。本人は年齢確認を出し直せ、承認されると元に戻る
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

-- ローカルに E2E などのデータが残っていても結果が変わらないよう、このトランザクションの中だけ
-- 既存の利用者を対象から外す（最後に rollback する）
update public.profiles set status = 'paused' where status = 'active';
delete from public.reports;

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                        raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000', id::uuid, 'authenticated', 'authenticated', email, '', now(),
       '{"provider":"email","providers":["email"]}', '{}', now(), now()
from (values
  ('4e7e0000-0000-0000-0000-000000000001', 'reverify-a@example.com'),
  ('4e7e0000-0000-0000-0000-000000000002', 'reverify-b@example.com'),
  ('4e7e0000-0000-0000-0000-000000000003', 'reverify-c@example.com')
) as u(id, email);

update public.profiles p
set display_name = v.name, gender = v.gender::public.gender, seeking_gender = v.seeking::public.gender,
    birth_date = v.birth::date, prefecture = '13', status = 'active', consented_at = now(),
    terms_version = '2026-11-24', questionnaire_completed_at = now(),
    age_verified_at = case when v.verified then now() end
from (values
  ('4e7e0000-0000-0000-0000-000000000001', 'しおり', 'female', 'male', '1995-04-01', true),
  ('4e7e0000-0000-0000-0000-000000000002', 'たくみ', 'male', 'female', '1993-08-15', true),
  ('4e7e0000-0000-0000-0000-000000000003', 'まだ', 'male', 'female', '1990-01-01', false)
) as v(id, name, gender, seeking, birth, verified)
where p.user_id = v.id::uuid;

select public.create_persona_version(id::uuid, '人物像', '{}', '{}', 'template', '0.1.0')
from (values ('4e7e0000-0000-0000-0000-000000000001'), ('4e7e0000-0000-0000-0000-000000000002'))
  as u(id);

-- しおりは、登録のときに年齢確認が承認済み
insert into public.age_verifications (user_id, document_type, status, reviewed_at, created_at)
values ('4e7e0000-0000-0000-0000-000000000001', 'drivers_license', 'approved',
        now() - interval '30 days', now() - interval '30 days');

-- たくみ（男性）は有料会員（正式公開の段階でもメッセージを送れる）
insert into public.subscriptions (user_id, status) values ('4e7e0000-0000-0000-0000-000000000002', 'active');

insert into public.agent_sessions (id, user_a, user_b, engine_name, engine_version, status)
values ('4e7e5e55-0000-0000-0000-000000000001', '4e7e0000-0000-0000-0000-000000000001',
        '4e7e0000-0000-0000-0000-000000000002', 'mock', 'test', 'done');
insert into public.matches (id, user_a, user_b, session_id)
values ('4e7ea7c0-0000-0000-0000-000000000001', '4e7e0000-0000-0000-0000-000000000001',
        '4e7e0000-0000-0000-0000-000000000002', '4e7e5e55-0000-0000-0000-000000000001');

select is(
  (select array_agg(display_name order by display_name) from public.list_matching_candidates()),
  array['しおり', 'たくみ'],
  '頼む前は、2人とも日次バッチの対象'
);

-- 利用者は頼めない
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"4e7e0000-0000-0000-0000-000000000002","role":"authenticated"}', true);
select throws_ok(
  $$select public.moderation_request_reverification('4e7e0000-0000-0000-0000-000000000001', null, 'x')$$,
  '42501', null, '利用者は、本人確認のやり直しを頼めない（運営だけ）'
);
reset role;

-- 運営が頼む（service role）
set local role service_role;
select lives_ok(
  $$select public.moderation_request_reverification('4e7e0000-0000-0000-0000-000000000001', null,
                                                    'なりすましの通報への対応')$$,
  '運営は、承認済みの人に本人確認のやり直しを頼める'
);
select throws_ok(
  $$select public.moderation_request_reverification('4e7e0000-0000-0000-0000-000000000001', null, 'x')$$,
  'P0002', null, 'すでに頼んでいる人には、重ねて頼めない'
);
select throws_ok(
  $$select public.moderation_request_reverification('4e7e0000-0000-0000-0000-000000000003', null, 'x')$$,
  'P0002', null, '年齢確認がまだの人には頼めない（ふつうの年齢確認を待つ）'
);
reset role;

select is(
  (select count(*)::int from public.moderation_actions
   where target_user_id = '4e7e0000-0000-0000-0000-000000000001' and action = 'request_reverification'),
  1,
  '頼んだことが運営の記録に残る'
);
select is(
  (select age_verified_at is not null from public.profiles where user_id = '4e7e0000-0000-0000-0000-000000000001'),
  true,
  '年齢確認の承認は消さない（性別の固定などの決まりを保つ）'
);
select is(
  (select array_agg(display_name order by display_name) from public.list_matching_candidates()),
  array['たくみ'],
  'やり直し中の人は、日次バッチの対象から外れる'
);

-- やり直し中の本人
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"4e7e0000-0000-0000-0000-000000000001","role":"authenticated"}', true);
select throws_ok(
  $$update public.profiles set reverification_requested_at = null
    where user_id = '4e7e0000-0000-0000-0000-000000000001'$$,
  '42501', null, '本人は、やり直しの依頼を消せない'
);
select throws_ok(
  $$update public.profiles set gender = 'male' where user_id = '4e7e0000-0000-0000-0000-000000000001'$$,
  '42501', null, 'やり直し中も、性別は変えられない'
);
select throws_ok(
  $$insert into public.messages (match_id, sender_id, body)
    values ('4e7ea7c0-0000-0000-0000-000000000001', '4e7e0000-0000-0000-0000-000000000001', 'こんにちは')$$,
  '42501', null, 'やり直しが済むまで、メッセージを送れない'
);
select isnt(public.issue_selfie_pose(), null, '自撮りのポーズの指定を受けられる');
select lives_ok(
  $$insert into public.age_verifications (user_id, document_type, storage_path, selfie_path,
                                          family_name, given_name)
    values ('4e7e0000-0000-0000-0000-000000000001', 'passport',
            '4e7e0000-0000-0000-0000-000000000001/doc.jpg', '4e7e0000-0000-0000-0000-000000000001/selfie.jpg',
            'YAMADA', 'TAKUMI')$$,
  '年齢確認（書類と自撮り）を出し直せる'
);
reset role;

-- お相手は送れる
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"4e7e0000-0000-0000-0000-000000000002","role":"authenticated"}', true);
select lives_ok(
  $$insert into public.messages (match_id, sender_id, body)
    values ('4e7ea7c0-0000-0000-0000-000000000001', '4e7e0000-0000-0000-0000-000000000002', 'こんにちは')$$,
  'お相手は、ふだんどおり送れる'
);
reset role;

-- 運営が承認すると元に戻る
select lives_ok(
  $$select * from public.review_age_verification(
      (select id from public.age_verifications
       where user_id = '4e7e0000-0000-0000-0000-000000000001' and status = 'pending'),
      null, 'approved')$$,
  '運営が出し直しを承認できる'
);
select is(
  (select reverification_requested_at from public.profiles where user_id = '4e7e0000-0000-0000-0000-000000000001'),
  null,
  '承認すると、やり直しの依頼が済む'
);
select is(
  (select array_agg(display_name order by display_name) from public.list_matching_candidates()),
  array['しおり', 'たくみ'],
  '承認されると、日次バッチの対象に戻る'
);
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"4e7e0000-0000-0000-0000-000000000001","role":"authenticated"}', true);
select lives_ok(
  $$insert into public.messages (match_id, sender_id, body)
    values ('4e7ea7c0-0000-0000-0000-000000000001', '4e7e0000-0000-0000-0000-000000000001', 'お待たせしました')$$,
  '承認されると、また送れる'
);
reset role;

select * from finish();
rollback;
