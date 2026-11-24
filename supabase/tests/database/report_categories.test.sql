-- 通報の種類：種類を付けて通報でき、理由の記述は「その他」のときだけ必須。
-- 未対応の「18歳未満の疑い」の通報がある人は、運営が対応するまで日次バッチの対象から外れる
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

-- ローカルに E2E などのデータが残っていても結果が変わらないよう、このトランザクションの中だけ
-- 既存の利用者を対象から外し、通報を消す（最後に rollback する）
update public.profiles set status = 'paused' where status = 'active';
delete from public.reports;

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                        raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000', id::uuid, 'authenticated', 'authenticated', email, '', now(),
       '{"provider":"email","providers":["email"]}', '{}', now(), now()
from (values
  ('ca7e0000-0000-0000-0000-000000000001', 'category-a@example.com'),
  ('ca7e0000-0000-0000-0000-000000000002', 'category-b@example.com'),
  ('ca7e0000-0000-0000-0000-000000000003', 'category-c@example.com')
) as u(id, email);

update public.profiles p
set display_name = v.name, gender = v.gender::public.gender, seeking_gender = v.seeking::public.gender,
    birth_date = v.birth::date, prefecture = '13', status = 'active', consented_at = now(),
    terms_version = '2026-11-23', questionnaire_completed_at = now(), age_verified_at = now()
from (values
  ('ca7e0000-0000-0000-0000-000000000001', 'つむぎ', 'female', 'male', '1995-04-01'),
  ('ca7e0000-0000-0000-0000-000000000002', 'はやと', 'male', 'female', '1993-08-15'),
  ('ca7e0000-0000-0000-0000-000000000003', 'いつき', 'male', 'female', '1990-01-01')
) as v(id, name, gender, seeking, birth)
where p.user_id = v.id::uuid;

select public.create_persona_version(id::uuid, '人物像', '{}', '{}', 'template', '0.1.0')
from (values ('ca7e0000-0000-0000-0000-000000000001'), ('ca7e0000-0000-0000-0000-000000000002'),
             ('ca7e0000-0000-0000-0000-000000000003')) as u(id);

-- つむぎには、はやと・いつきとの AIマッチングが届いている（通報できる相手）
insert into public.agent_sessions (id, user_a, user_b, engine_name, engine_version, status)
values ('ca7e5e55-0000-0000-0000-000000000002', 'ca7e0000-0000-0000-0000-000000000001',
        'ca7e0000-0000-0000-0000-000000000002', 'mock', 'test', 'done'),
       ('ca7e5e55-0000-0000-0000-000000000003', 'ca7e0000-0000-0000-0000-000000000001',
        'ca7e0000-0000-0000-0000-000000000003', 'mock', 'test', 'done');
insert into public.proposals (session_id, user_id, counterpart_id, expires_at)
values ('ca7e5e55-0000-0000-0000-000000000002', 'ca7e0000-0000-0000-0000-000000000001',
        'ca7e0000-0000-0000-0000-000000000002', now() + interval '7 days'),
       ('ca7e5e55-0000-0000-0000-000000000003', 'ca7e0000-0000-0000-0000-000000000001',
        'ca7e0000-0000-0000-0000-000000000003', now() + interval '7 days');

select is(
  (select array_agg(display_name order by display_name) from public.list_matching_candidates()),
  array['いつき', 'つむぎ', 'はやと'],
  '通報がなければ、3人とも日次バッチの対象'
);

-- -----------------------------------------------------------------------------
-- 通報する（利用者として）
-- -----------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"ca7e0000-0000-0000-0000-000000000001","role":"authenticated"}', true);
select lives_ok(
  $$insert into public.reports (reporter_id, reported_id, category)
    values ('ca7e0000-0000-0000-0000-000000000001', 'ca7e0000-0000-0000-0000-000000000002', 'minor')$$,
  '種類を選べば、理由を書かずに通報できる'
);
select lives_ok(
  $$insert into public.reports (reporter_id, reported_id, category, reason)
    values ('ca7e0000-0000-0000-0000-000000000001', 'ca7e0000-0000-0000-0000-000000000003', 'scam',
            '投資の話をされた')$$,
  '種類と理由をあわせて通報できる'
);
select throws_ok(
  $$insert into public.reports (reporter_id, reported_id, category)
    values ('ca7e0000-0000-0000-0000-000000000001', 'ca7e0000-0000-0000-0000-000000000003', 'other')$$,
  '23514', null, '「その他」は理由がないと通報できない'
);
select throws_ok(
  $$insert into public.reports (reporter_id, reported_id, category, reason)
    values ('ca7e0000-0000-0000-0000-000000000001', 'ca7e0000-0000-0000-0000-000000000003', 'harassment', '')$$,
  '23514', null, '理由は空の文字にしない（書かないときは null）'
);
select lives_ok(
  $$insert into public.reports (reporter_id, reported_id, reason)
    values ('ca7e0000-0000-0000-0000-000000000001', 'ca7e0000-0000-0000-0000-000000000003', '理由だけの通報')$$,
  '種類を指定しなければ「その他」（これまでの通報と同じ形）'
);
reset role;

select results_eq(
  $$select category::text as category_text, reason from public.reports
    where reported_id = 'ca7e0000-0000-0000-0000-000000000003' order by category_text$$,
  $$values ('other', '理由だけの通報'), ('scam', '投資の話をされた')$$,
  '種類と理由が残る'
);

-- -----------------------------------------------------------------------------
-- 日次バッチの対象者
-- -----------------------------------------------------------------------------
select is(
  (select array_agg(display_name order by display_name) from public.list_matching_candidates()),
  array['いつき', 'つむぎ'],
  '未対応の「18歳未満の疑い」の通報がある人は、1件でも日次バッチの対象から外れる（ほかの種類は件数のしきい値まで外れない）'
);

update public.reports set status = 'dismissed', resolved_at = now()
where reported_id = 'ca7e0000-0000-0000-0000-000000000002';
select is(
  (select array_agg(display_name order by display_name) from public.list_matching_candidates()),
  array['いつき', 'つむぎ', 'はやと'],
  '運営が問題なしとして閉じると、日次バッチの対象に戻る'
);

select * from finish();
rollback;
