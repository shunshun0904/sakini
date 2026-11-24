-- 運営による非表示：メッセージ（元に戻せる）・写真・表示名と、その記録。利用者からは呼べない・読めない
-- ローカルに残っている E2E の非表示の記録に左右されないよう、数えるのはこのテストの利用者とメッセージだけ
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                        raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000', id::uuid, 'authenticated', 'authenticated', email, '', now(),
       '{"provider":"email","providers":["email"]}', '{}', now(), now()
from (values
  ('d1111111-1111-1111-1111-111111111111', 'mod-a@example.com'),
  ('d2222222-2222-2222-2222-222222222222', 'mod-b@example.com'),
  ('d9999999-9999-9999-9999-999999999999', 'mod-ops@example.com')
) as u(id, email);

-- A は女性（メッセージを読む権利がある。サービスの段階によらない）
update public.profiles p
set display_name = v.name, status = 'active', gender = v.gender::public.gender
from (values
  ('d1111111-1111-1111-1111-111111111111', 'ひより', 'female'),
  ('d2222222-2222-2222-2222-222222222222', 'ひどい名前', 'male')
) as v(id, name, gender)
where p.user_id = v.id::uuid;

insert into public.questionnaire_answers (user_id, question_id, answer)
values ('d2222222-2222-2222-2222-222222222222', 'display_name', '"ひどい名前"'),
       ('d2222222-2222-2222-2222-222222222222', 'self_intro', '"よろしく"');
update public.profiles set answers_updated_at = now() - interval '1 day'
where user_id = 'd2222222-2222-2222-2222-222222222222';

insert into public.agent_sessions (id, user_a, user_b, engine_name, engine_version, status)
values ('6e550001-0000-0000-0000-000000000001', 'd1111111-1111-1111-1111-111111111111',
        'd2222222-2222-2222-2222-222222222222', 'mock', 'test', 'done');
insert into public.matches (id, user_a, user_b, session_id)
values ('4a7c0001-0000-0000-0000-000000000001', 'd1111111-1111-1111-1111-111111111111',
        'd2222222-2222-2222-2222-222222222222', '6e550001-0000-0000-0000-000000000001');
insert into public.messages (id, match_id, sender_id, body)
values ('7e5a0001-0000-0000-0000-000000000001', '4a7c0001-0000-0000-0000-000000000001',
        'd2222222-2222-2222-2222-222222222222', 'LINE 教えて。お金の話もしよう');
insert into public.photos (id, user_id, storage_path, review_status)
values ('9a070001-0000-0000-0000-000000000001', 'd2222222-2222-2222-2222-222222222222',
        'd2222222-2222-2222-2222-222222222222/mod-test.jpg', 'approved');
insert into public.reports (id, reporter_id, reported_id, match_id, reason)
values ('aeb00001-0000-0000-0000-000000000001', 'd1111111-1111-1111-1111-111111111111',
        'd2222222-2222-2222-2222-222222222222', '4a7c0001-0000-0000-0000-000000000001', '勧誘されました');

-- 利用者からは呼べない・読めない
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"d1111111-1111-1111-1111-111111111111","role":"authenticated"}', true);
select throws_ok(
  $$select public.moderation_hide_message('7e5a0001-0000-0000-0000-000000000001', 'd1111111-1111-1111-1111-111111111111', 'x')$$,
  '42501', null, '利用者は非表示の関数を呼べない'
);
select throws_ok($$select * from public.hidden_messages$$, '42501', null, '利用者は元の本文を読めない');
select throws_ok($$select * from public.moderation_actions$$, '42501', null, '利用者は非表示の記録を読めない');
reset role;

-- メッセージを非表示にする
select lives_ok(
  $$select public.moderation_hide_message('7e5a0001-0000-0000-0000-000000000001',
      'd9999999-9999-9999-9999-999999999999', '通報への対応', 'aeb00001-0000-0000-0000-000000000001')$$,
  '運営はメッセージを非表示にできる'
);
select results_eq(
  $$select body, hidden_at is not null from public.messages where id = '7e5a0001-0000-0000-0000-000000000001'$$,
  $$values ('このメッセージは運営が非表示にしました'::text, true)$$,
  '本文は決まった文言に置き換わる'
);
select is(
  (select original_body from public.hidden_messages where message_id = '7e5a0001-0000-0000-0000-000000000001'),
  'LINE 教えて。お金の話もしよう',
  '元の本文は運営だけの表に残る'
);

-- お相手（利用者）には、置き換えた文言だけが見える
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"d1111111-1111-1111-1111-111111111111","role":"authenticated"}', true);
select is(
  (select body from public.messages where id = '7e5a0001-0000-0000-0000-000000000001'),
  'このメッセージは運営が非表示にしました',
  'お相手には元の本文が見えない'
);
reset role;

select lives_ok(
  $$select public.moderation_hide_message('7e5a0001-0000-0000-0000-000000000001',
      'd9999999-9999-9999-9999-999999999999', 'もう一度')$$,
  '非表示のものをもう一度非表示にしても壊れない'
);
select is(
  (select original_body from public.hidden_messages where message_id = '7e5a0001-0000-0000-0000-000000000001'),
  'LINE 教えて。お金の話もしよう',
  '二度目でも元の本文は上書きされない'
);

-- 元に戻す
select lives_ok(
  $$select public.moderation_restore_message('7e5a0001-0000-0000-0000-000000000001',
      'd9999999-9999-9999-9999-999999999999', '誤って非表示にした')$$,
  '運営は非表示を元に戻せる'
);
select results_eq(
  $$select body, hidden_at is null from public.messages where id = '7e5a0001-0000-0000-0000-000000000001'$$,
  $$values ('LINE 教えて。お金の話もしよう'::text, true)$$,
  '元の本文に戻る'
);
select is(
  (select count(*)::int from public.hidden_messages where message_id = '7e5a0001-0000-0000-0000-000000000001'),
  0,
  '戻したら運営だけの表からも消える'
);

-- 写真を非表示にする
select lives_ok(
  $$select public.moderation_hide_photo('9a070001-0000-0000-0000-000000000001',
      'd9999999-9999-9999-9999-999999999999', '不適切な写真', 'aeb00001-0000-0000-0000-000000000001')$$,
  '運営は写真を非表示にできる'
);
select results_eq(
  $$select review_status::text, reject_reason, reviewed_by::text from public.photos
    where id = '9a070001-0000-0000-0000-000000000001'$$,
  $$values ('rejected', '不適切な写真', 'd9999999-9999-9999-9999-999999999999')$$,
  '写真は却下になり、お相手に出なくなる'
);

-- 表示名を初期化する
select lives_ok(
  $$select public.moderation_reset_display_name('d2222222-2222-2222-2222-222222222222',
      'd9999999-9999-9999-9999-999999999999', '不適切な表示名', 'aeb00001-0000-0000-0000-000000000001')$$,
  '運営は表示名を初期化できる'
);
select is(
  (select display_name from public.profiles where user_id = 'd2222222-2222-2222-2222-222222222222'),
  null,
  'プロフィールの表示名が消える'
);
select results_eq(
  $$select question_id from public.questionnaire_answers where user_id = 'd2222222-2222-2222-2222-222222222222'$$,
  $$values ('self_intro'::text)$$,
  '質問票の表示名の回答だけが消える'
);
select ok(
  (select answers_updated_at > now() - interval '1 minute' from public.profiles
   where user_id = 'd2222222-2222-2222-2222-222222222222'),
  'あなたのAIを作り直す対象になる（質問票の回答を変えた日時が新しくなる）'
);

-- 記録
select results_eq(
  $$select action, target_user_id::text, operator_id::text from public.moderation_actions
    where target_user_id = 'd2222222-2222-2222-2222-222222222222' order by created_at, action$$,
  $$values ('hide_message', 'd2222222-2222-2222-2222-222222222222', 'd9999999-9999-9999-9999-999999999999'),
           ('hide_photo', 'd2222222-2222-2222-2222-222222222222', 'd9999999-9999-9999-9999-999999999999'),
           ('reset_display_name', 'd2222222-2222-2222-2222-222222222222', 'd9999999-9999-9999-9999-999999999999'),
           ('restore_message', 'd2222222-2222-2222-2222-222222222222', 'd9999999-9999-9999-9999-999999999999')$$,
  'すべての操作を、誰が何をしたかと一緒に記録する（二度目の非表示は記録しない）'
);

select throws_ok(
  $$select public.moderation_hide_photo('00000000-0000-0000-0000-000000000000', 'd9999999-9999-9999-9999-999999999999', 'x')$$,
  'P0002', null, 'ない写真はエラー'
);

select * from finish();
rollback;
