-- AI が作った内容の報告：本人名義で作れる（AIどうしの会話は提案の当事者だけ）。参照は運営者だけ
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                        raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000', id::uuid, 'authenticated', 'authenticated', email, '', now(),
       '{"provider":"email","providers":["email"]}', '{}', now(), now()
from (values
  ('a1110000-0000-0000-0000-000000000001', 'aireport-a@example.com'),
  ('a1110000-0000-0000-0000-000000000002', 'aireport-b@example.com'),
  ('a1110000-0000-0000-0000-000000000003', 'aireport-c@example.com')
) as u(id, email);

-- A と B の AIどうしの会話。A には提案が届いている。C は関係がない
insert into public.agent_sessions (id, user_a, user_b, engine_name, engine_version, status)
values ('a1115e55-0000-0000-0000-000000000001', 'a1110000-0000-0000-0000-000000000001',
        'a1110000-0000-0000-0000-000000000002', 'mock', 'test', 'done');
insert into public.agent_messages (session_id, turn, speaker, content)
values ('a1115e55-0000-0000-0000-000000000001', 0, 'a', 'はじめまして'),
       ('a1115e55-0000-0000-0000-000000000001', 1, 'b', '不快な発言');
insert into public.proposals (session_id, user_id, counterpart_id, expires_at)
values ('a1115e55-0000-0000-0000-000000000001', 'a1110000-0000-0000-0000-000000000001',
        'a1110000-0000-0000-0000-000000000002', now() + interval '7 days');

-- A：提案を受けた会話は報告できる
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"a1110000-0000-0000-0000-000000000001","role":"authenticated"}', true);
select lives_ok(
  $$insert into public.ai_content_reports (reporter_id, source, category, session_id, turn, excerpt)
    values ('a1110000-0000-0000-0000-000000000001', 'conversation', 'offensive',
            'a1115e55-0000-0000-0000-000000000001', 1, '不快な発言')$$,
  '提案を受けた当事者は、AIどうしの会話を報告できる'
);
select lives_ok(
  $$insert into public.ai_content_reports (reporter_id, source, category, session_id, excerpt)
    values ('a1110000-0000-0000-0000-000000000001', 'profile', 'discriminatory',
            'a1115e55-0000-0000-0000-000000000001', 'お相手の自己紹介の内容')$$,
  '提案を受けた当事者は、お相手の自己紹介を報告できる'
);
select lives_ok(
  $$insert into public.ai_content_reports (reporter_id, source, category, excerpt, detail)
    values ('a1110000-0000-0000-0000-000000000001', 'preview', 'not_me', 'サンプル会話の内容', '自分らしくない')$$,
  'サンプル会話を報告できる'
);
select throws_ok(
  $$insert into public.ai_content_reports (reporter_id, source, category, excerpt)
    values ('a1110000-0000-0000-0000-000000000002', 'persona', 'other', 'なりすまし')$$,
  '42501', null, 'ほかの人の名義では報告できない'
);
select throws_ok(
  $$insert into public.ai_content_reports (reporter_id, source, category, excerpt, status)
    values ('a1110000-0000-0000-0000-000000000001', 'persona', 'other', '対応済みにする', 'resolved')$$,
  '42501', null, '状態は指定できない（未対応から始まる）'
);
select throws_ok(
  $$insert into public.ai_content_reports (reporter_id, source, category, excerpt, session_id)
    values ('a1110000-0000-0000-0000-000000000001', 'preview', 'other', 'x',
            'a1115e55-0000-0000-0000-000000000001')$$,
  '23514', null, '会話の報告でなければ、会話は指定できない'
);
select is_empty(
  $$select id from public.ai_content_reports$$,
  '利用者は報告を読めない（自分の報告も）'
);
reset role;

-- C：関係のない会話は報告できない
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"a1110000-0000-0000-0000-000000000003","role":"authenticated"}', true);
select throws_ok(
  $$insert into public.ai_content_reports (reporter_id, source, category, session_id, excerpt)
    values ('a1110000-0000-0000-0000-000000000003', 'conversation', 'offensive',
            'a1115e55-0000-0000-0000-000000000001', '見えないはずの会話')$$,
  '42501', null, '提案を受けていない会話は報告できない'
);
select throws_ok(
  $$insert into public.ai_content_reports (reporter_id, source, category, session_id, excerpt)
    values ('a1110000-0000-0000-0000-000000000003', 'profile', 'offensive',
            'a1115e55-0000-0000-0000-000000000001', '見えないはずの自己紹介')$$,
  '42501', null, '提案を受けていないお相手の自己紹介は報告できない'
);
reset role;

-- 運営者のトークン（二要素認証済み）でも読めない。参照は管理画面のサーバーだけ（設計判断 152）
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"a1110000-0000-0000-0000-000000000003","role":"authenticated","aal":"aal2","app_metadata":{"role":"operator"}}', true);
select is_empty(
  $$select 1 from public.ai_content_reports where reporter_id = 'a1110000-0000-0000-0000-000000000001'$$,
  '運営者のトークンでも、報告は読めない'
);
reset role;
select results_eq(
  $$select source::text, category::text, status::text from public.ai_content_reports
    where reporter_id = 'a1110000-0000-0000-0000-000000000001' order by created_at, source$$,
  $$values ('conversation', 'offensive', 'open'), ('preview', 'not_me', 'open'), ('profile', 'discriminatory', 'open')$$,
  '報告は作られている（管理画面のサーバーが読む）'
);

select * from finish();
rollback;
