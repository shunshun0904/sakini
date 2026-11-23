-- 質問票を直したら、あなたのAI（ペルソナ）を作り直す：古いかどうかの判定と、日次バッチの対象
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                        raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
values ('00000000-0000-0000-0000-000000000000', 'e1000000-0000-0000-0000-000000000001', 'authenticated',
        'authenticated', 'refresh@example.com', '', now(), '{"provider":"email","providers":["email"]}', '{}', now(), now());
update public.profiles
set display_name = 'みなみ', gender = 'female', seeking_gender = 'male', status = 'active',
    questionnaire_completed_at = now(), age_verified_at = now()
where user_id = 'e1000000-0000-0000-0000-000000000001';

-- 回答を保存すると、変えた日時が入る
insert into public.questionnaire_answers (user_id, question_id, answer)
values ('e1000000-0000-0000-0000-000000000001', 'self_intro', '"はじめまして"');
select isnt(
  (select answers_updated_at from public.profiles where user_id = 'e1000000-0000-0000-0000-000000000001'),
  null,
  '回答を保存すると、回答を変えた日時が入る'
);

-- あなたのAIを作った直後は古くない
select public.create_persona_version('e1000000-0000-0000-0000-000000000001', '人物像', '{}', '{}', 'template', '0.1.0');
select is(public.persona_is_stale('e1000000-0000-0000-0000-000000000001'), false, 'あなたのAIを作った直後は古くない');

-- 回答を変えると古くなり、日次バッチで作り直す対象になる
update public.agent_personas set created_at = now() - interval '1 hour'
where user_id = 'e1000000-0000-0000-0000-000000000001';
update public.questionnaire_answers set answer = '"よろしくお願いします"'
where user_id = 'e1000000-0000-0000-0000-000000000001' and question_id = 'self_intro';
select is(public.persona_is_stale('e1000000-0000-0000-0000-000000000001'), true, '回答を変えると、あなたのAIは古くなる');
select is(
  (select count(*) from public.list_stale_personas(1000) where user_id = 'e1000000-0000-0000-0000-000000000001'),
  1::bigint,
  '日次バッチで作り直す対象になる'
);
select is((select count(*) from public.list_stale_personas(0)), 0::bigint, '件数の上限を守る');

-- お休み中の人は、日次バッチでは作り直さない（会話の相手にならないため）
update public.profiles set status = 'paused' where user_id = 'e1000000-0000-0000-0000-000000000001';
select is(
  (select count(*) from public.list_stale_personas(1000) where user_id = 'e1000000-0000-0000-0000-000000000001'),
  0::bigint,
  'お休み中の人は、日次バッチでは作り直さない'
);
update public.profiles set status = 'active' where user_id = 'e1000000-0000-0000-0000-000000000001';

-- 作り直すと古くなくなる
select public.create_persona_version('e1000000-0000-0000-0000-000000000001', '新しい人物像', '{}', '{}', 'template', '0.1.0');
select is(public.persona_is_stale('e1000000-0000-0000-0000-000000000001'), false, '作り直すと、古くなくなる');

-- 回答を消したときも古くなる
update public.agent_personas set created_at = now() - interval '1 hour'
where user_id = 'e1000000-0000-0000-0000-000000000001' and is_active;
delete from public.questionnaire_answers
where user_id = 'e1000000-0000-0000-0000-000000000001' and question_id = 'self_intro';
select is(public.persona_is_stale('e1000000-0000-0000-0000-000000000001'), true, '回答を消したときも、あなたのAIは古くなる');

-- 利用者は、判定の関数を直接は使えない（API が本人を確かめてから使う）
set local role authenticated;
set local request.jwt.claims to '{"sub":"e1000000-0000-0000-0000-000000000001","role":"authenticated"}';
select throws_ok(
  $$ select public.persona_is_stale('e1000000-0000-0000-0000-000000000001') $$,
  '42501',
  null,
  '利用者は、古いかどうかの判定を直接は使えない'
);
select throws_ok(
  $$ select * from public.list_stale_personas(10) $$,
  '42501',
  null,
  '利用者は、作り直す対象の一覧を使えない'
);
reset role;

select * from finish();
rollback;
