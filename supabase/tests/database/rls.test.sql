-- RLS と列単位の権限が設計書「データモデル」の参照範囲どおりに効くことを確かめる。
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

-- -----------------------------------------------------------------------------
-- 準備：利用者 A・B・C と運営者 OP
-- -----------------------------------------------------------------------------
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                        raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
values
  ('00000000-0000-0000-0000-000000000000', '11111111-1111-1111-1111-111111111111', 'authenticated', 'authenticated',
   'a@example.com', '', now(), '{"provider":"email","providers":["email"]}', '{}', now(), now()),
  ('00000000-0000-0000-0000-000000000000', '22222222-2222-2222-2222-222222222222', 'authenticated', 'authenticated',
   'b@example.com', '', now(), '{"provider":"email","providers":["email"]}', '{}', now(), now()),
  ('00000000-0000-0000-0000-000000000000', '33333333-3333-3333-3333-333333333333', 'authenticated', 'authenticated',
   'c@example.com', '', now(), '{"provider":"email","providers":["email"]}', '{}', now(), now()),
  ('00000000-0000-0000-0000-000000000000', '99999999-9999-9999-9999-999999999999', 'authenticated', 'authenticated',
   'op@example.com', '', now(), '{"provider":"email","providers":["email"],"role":"operator"}', '{}', now(), now());

-- 登録トリガーで profiles ができている
select is(
  (select count(*) from public.profiles where user_id in (
    '11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222222',
    '33333333-3333-3333-3333-333333333333', '99999999-9999-9999-9999-999999999999')),
  4::bigint,
  '登録時に profiles が作られる'
);

select is(
  (select status::text || '/' || plan from public.profiles where user_id = '11111111-1111-1111-1111-111111111111'),
  'onboarding/free',
  'profiles の初期値は onboarding と free'
);

-- 全テーブルで RLS が有効
select is(
  (select count(*) from pg_tables where schemaname = 'public' and not rowsecurity),
  0::bigint,
  'public の全テーブルで RLS が有効'
);

select is(
  (select count(*) from pg_tables where schemaname = 'public'),
  49::bigint,
  'public のテーブルは設計書の15個と、有料会員（subscriptions）、友だち紹介（referral_codes・referrals・referral_rewards）、顔認証のポーズの指定（selfie_challenges）、運営の非表示（hidden_messages・moderation_actions）、運営への通知の記録（ops_alerts）、障害などのお知らせ（site_notices）、AI が作った内容の報告（ai_content_reports）、審査用アカウント（review_accounts）、注意のメッセージの確認（message_caution_reviews）、運営者の操作の記録（operator_audit_log）、日ごとの利用状況の数（daily_counts）、利用者の声（feedback）、端末と通信元の記録（account_signals）、会話の不適切な内容（conversation_flags）、プッシュ通知の宛先（push_tokens）、Google Play に渡す ID（store_accounts）、Google Play の購入（google_play_purchases）、位置情報（user_locations）、さがす（discover_lists・picks・photo_previews・discover_bonuses・discover_hides）、退会の手前で選ばれたもの（withdrawal_choices）、広告の来た元（signup_attributions）、年齢確認の機械の確認の結果（age_verification_checks）、AI との会話（ai_chats・ai_chat_turns・ai_chat_flags）、顔写真の小さな写し（photo_thumbnails）、「私らしくない」の希望（voice_requests）の49個'
);

-- A と B は同意済み・提供エリア内（東京・神奈川）
update public.profiles
set consented_at = now(), terms_version = '2026-11-23', prefecture = '13', display_name = 'エー',
    gender = 'female', seeking_gender = 'male', birth_date = '1995-04-01'
where user_id = '11111111-1111-1111-1111-111111111111';
update public.profiles
set consented_at = now(), terms_version = '2026-11-23', prefecture = '14', display_name = 'ビー',
    gender = 'male', seeking_gender = 'female', birth_date = '1993-08-15'
where user_id = '22222222-2222-2222-2222-222222222222';

-- -----------------------------------------------------------------------------
-- anon は何も読めない
-- -----------------------------------------------------------------------------
set local role anon;
select throws_ok(
  $$ select * from public.profiles $$,
  '42501', null,
  'anon は profiles を読めない'
);
select is(
  public.get_service_area_prefectures(),
  (select array_agg(lpad(n::text, 2, '0') order by n) from generate_series(1, 47) as n),
  'anon でも提供エリア（初期値は全国の47都道府県）は取得できる'
);
reset role;

-- -----------------------------------------------------------------------------
-- profiles：本人のみ読み書き、plan と status などは変更できない
-- -----------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims to '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}';

select is((select count(*) from public.profiles), 1::bigint, 'A が読める profiles は自分の1行だけ');

select lives_ok(
  $$ update public.profiles set display_name = 'エーさん' where user_id = '11111111-1111-1111-1111-111111111111' $$,
  'A は自分の表示名を変更できる'
);
select throws_ok(
  $$ update public.profiles set status = 'active' where user_id = '11111111-1111-1111-1111-111111111111' $$,
  '42501', null,
  'A は自分の status を変更できない'
);
select throws_ok(
  $$ update public.profiles set plan = 'free' where user_id = '11111111-1111-1111-1111-111111111111' $$,
  '42501', null,
  'A は自分の plan を変更できない'
);
select throws_ok(
  $$ update public.profiles set prefecture = '01' where user_id = '11111111-1111-1111-1111-111111111111' $$,
  '42501', null,
  'A は居住地を直接変更できない（API 経由のみ）'
);
select throws_ok(
  $$ update public.profiles set age_verified_at = now() where user_id = '11111111-1111-1111-1111-111111111111' $$,
  '42501', null,
  'A は年齢確認済みに自分で変更できない'
);
update public.profiles set display_name = '乗っ取り' where user_id = '22222222-2222-2222-2222-222222222222';
reset role;

select is(
  (select display_name from public.profiles where user_id = '22222222-2222-2222-2222-222222222222'),
  'ビー',
  'A は B の profiles を変更できない'
);

-- -----------------------------------------------------------------------------
-- age_verifications：本人は作成と状態の参照のみ
-- -----------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims to '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}';

-- 顔認証：自撮りと、サーバーが指定したポーズがないと申請できない
select throws_ok(
  $$ insert into public.age_verifications (user_id, document_type, storage_path)
     values ('11111111-1111-1111-1111-111111111111', 'drivers_license', '11111111-1111-1111-1111-111111111111/doc.jpg') $$,
  '42501', null,
  'A は自撮りなしでは年齢確認を申請できない'
);
select throws_ok(
  $$ insert into public.age_verifications (user_id, document_type, storage_path, selfie_path, family_name)
     values ('11111111-1111-1111-1111-111111111111', 'drivers_license',
             '11111111-1111-1111-1111-111111111111/doc.jpg', '11111111-1111-1111-1111-111111111111/selfie.jpg', '山田') $$,
  '42501', null,
  'A はポーズの指定を受ける前には申請できない'
);
select set_config('test.pose', public.issue_selfie_pose(), true);
select ok(
  current_setting('test.pose') in ('peace', 'thumbs_up', 'open_palm', 'index_up', 'point_cheek'),
  'ポーズはサーバーが決まった種類から選ぶ'
);
select is(public.issue_selfie_pose(), current_setting('test.pose'), '申請するまでは同じポーズのまま（選び直せない）');
select throws_ok(
  $$ insert into public.selfie_challenges (user_id, pose)
     values ('11111111-1111-1111-1111-111111111111', 'peace') $$,
  '42501', null,
  'A はポーズを自分で決められない'
);
select throws_ok(
  $$ insert into public.age_verifications (user_id, document_type, storage_path, selfie_path, family_name)
     values ('11111111-1111-1111-1111-111111111111', 'drivers_license',
             '11111111-1111-1111-1111-111111111111/doc.jpg', '22222222-2222-2222-2222-222222222222/selfie.jpg', '山田') $$,
  '42501', null,
  'A は他人のフォルダの自撮りで申請できない'
);
select throws_ok(
  $$ insert into public.age_verifications (user_id, document_type, storage_path, selfie_path, family_name)
     values ('11111111-1111-1111-1111-111111111111', 'drivers_license',
             '11111111-1111-1111-1111-111111111111/doc.jpg', '11111111-1111-1111-1111-111111111111/doc.jpg', '山田') $$,
  '42501', null,
  'A は書類と同じ画像を自撮りとして出せない'
);
select lives_ok(
  $$ insert into public.age_verifications (user_id, document_type, storage_path, selfie_path, family_name)
     values ('11111111-1111-1111-1111-111111111111', 'drivers_license',
             '11111111-1111-1111-1111-111111111111/doc.jpg', '11111111-1111-1111-1111-111111111111/selfie.jpg', '山田') $$,
  'A は自分のフォルダの書類と、指定のポーズの自撮りで年齢確認を申請できる'
);
select is(
  (select selfie_pose from public.age_verifications where user_id = '11111111-1111-1111-1111-111111111111'),
  current_setting('test.pose'),
  '申請には、指定したポーズが記録される'
);
select is((select count(*) from public.selfie_challenges), 0::bigint, '申請すると、ポーズの指定は消える');
select isnt(public.issue_selfie_pose(), null, '出し直すときは、新しくポーズを指定する');
select throws_ok(
  $$ insert into public.age_verifications (user_id, document_type, storage_path, selfie_path, family_name)
     values ('11111111-1111-1111-1111-111111111111', 'passport',
             '11111111-1111-1111-1111-111111111111/doc2.jpg', '11111111-1111-1111-1111-111111111111/selfie2.jpg', '山田') $$,
  '23505', null,
  '審査待ちは1人1件まで'
);
select throws_ok(
  $$ insert into public.age_verifications (user_id, document_type, storage_path)
     values ('22222222-2222-2222-2222-222222222222', 'passport', '22222222-2222-2222-2222-222222222222/doc.jpg') $$,
  '42501', null,
  'A は B の名義で申請できない'
);
select throws_ok(
  $$ insert into public.age_verifications (user_id, document_type, storage_path, status)
     values ('11111111-1111-1111-1111-111111111111', 'passport', '11111111-1111-1111-1111-111111111111/x.jpg', 'approved') $$,
  '42501', null,
  'A は審査状態を指定して申請できない'
);
select throws_ok(
  $$ update public.age_verifications set status = 'approved' $$,
  '42501', null,
  'A は審査状態を変更できない'
);
select is((select count(*) from public.age_verifications), 1::bigint, 'A は自分の申請だけ読める');
reset role;

-- B は他人（A）のフォルダのパスでは申請できない
set local role authenticated;
set local request.jwt.claims to '{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated"}';
select throws_ok(
  $$ insert into public.age_verifications (user_id, document_type, storage_path)
     values ('22222222-2222-2222-2222-222222222222', 'passport', '11111111-1111-1111-1111-111111111111/doc.jpg') $$,
  '42501', null,
  'B は A のフォルダの画像で申請できない'
);
select is((select count(*) from public.age_verifications), 0::bigint, 'B から A の申請は見えない');
select is((select count(*) from public.selfie_challenges), 0::bigint, 'B から A のポーズの指定は見えない');
reset role;

set local role anon;
select throws_ok(
  $$ select public.issue_selfie_pose() $$,
  '42501', null,
  '未ログインではポーズの指定を受けられない'
);
reset role;

-- 同意していない C は申請できない
set local role authenticated;
set local request.jwt.claims to '{"sub":"33333333-3333-3333-3333-333333333333","role":"authenticated"}';
select throws_ok(
  $$ insert into public.age_verifications (user_id, document_type, storage_path)
     values ('33333333-3333-3333-3333-333333333333', 'passport', '33333333-3333-3333-3333-333333333333/doc.jpg') $$,
  '42501', null,
  '同意と居住地の登録が済んでいない C は申請できない'
);
reset role;

-- -----------------------------------------------------------------------------
-- questionnaire_answers：本人のみ読み書き
-- -----------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims to '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}';
select lives_ok(
  $$ insert into public.questionnaire_answers (user_id, question_id, answer)
     values ('11111111-1111-1111-1111-111111111111', 'smoking', '"never"') $$,
  'A は自分の回答を保存できる'
);
select throws_ok(
  $$ insert into public.questionnaire_answers (user_id, question_id, answer)
     values ('22222222-2222-2222-2222-222222222222', 'smoking', '"never"') $$,
  '42501', null,
  'A は B の回答を保存できない'
);
reset role;

-- -----------------------------------------------------------------------------
-- service_settings / plan_limits
-- -----------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims to '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}';
select throws_ok(
  $$ select count(*) from public.service_settings $$,
  '42501', null,
  '一般の利用者は service_settings を読めない'
);
select is((select daily_sessions from public.plan_limits where plan = 'free'), 2, 'plan_limits（free の K=2。設計判断 197）は読める');
select throws_ok(
  $$ update public.plan_limits set daily_sessions = 100 $$,
  '42501', null,
  'plan_limits は変更できない'
);
reset role;

-- 運営者のトークン（二要素認証まで済んだもの）でも、Supabase の API から直接は読み書きできない。
-- 運営の読み書きは、管理画面のサーバーが secret キーで行う（WAF の絞り込みと操作の記録を通る。設計判断 152）
set local role authenticated;
set local request.jwt.claims to '{"sub":"99999999-9999-9999-9999-999999999999","role":"authenticated","aal":"aal2","app_metadata":{"role":"operator"}}';
select is(public.is_operator(), true, '二要素認証まで済んだ運営者は、運営者として扱う');
select throws_ok(
  $$ select count(*) from public.service_settings $$,
  '42501', null,
  '運営者のトークンでも service_settings を読めない'
);
select throws_ok(
  $$ update public.service_settings set value = '"live"' where key = 'service_phase' $$,
  '42501', null,
  '運営者のトークンでも service_settings を書き換えられない（段階は管理画面から set_service_phase で変え、操作を記録する）'
);
reset role;
select is((select count(*) from public.service_settings), 19::bigint, 'service_settings は19個（運営への通知の基準4つ、アプリの最低バージョン、年齢確認の却下の上限、しばらく開いていないとみなす日数、挙動テストの入り切り、AI との会話の4つ（入り切り・1日の往復と人数・1日のトークンの上限）、AI どうしの数晩の会話の時刻の決まり（設計判断 197）を含む）');

-- 二要素認証をしていない（aal1 の）運営者は、運営者として扱わない
set local role authenticated;
set local request.jwt.claims to '{"sub":"99999999-9999-9999-9999-999999999999","role":"authenticated","aal":"aal1","app_metadata":{"role":"operator"}}';
select is(public.is_operator(), false, '二要素認証をしていない運営者は、運営者として扱わない');
select throws_ok(
  $$ select count(*) from public.service_settings $$,
  '42501', null,
  '二要素認証をしていない運営者は service_settings を読めない'
);
reset role;

-- -----------------------------------------------------------------------------
-- agent_sessions / agent_messages / agent_judgments：提案が作られた後、当事者のみ
-- -----------------------------------------------------------------------------
insert into public.agent_sessions (id, user_a, user_b, engine_name, engine_version, status)
values ('aaaaaaaa-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111',
        '22222222-2222-2222-2222-222222222222', 'mock', '0.1.0', 'done');
insert into public.agent_messages (session_id, turn, speaker, content) values
  ('aaaaaaaa-0000-0000-0000-000000000001', 0, 'a', 'こんにちは'),
  ('aaaaaaaa-0000-0000-0000-000000000001', 1, 'b', 'はじめまして');
insert into public.agent_judgments (session_id, side, decision, score, reasons) values
  ('aaaaaaaa-0000-0000-0000-000000000001', 'a', 'ok', 0.8, '["話題が広がった"]'),
  ('aaaaaaaa-0000-0000-0000-000000000001', 'b', 'ok', 0.7, '["価値観が近い"]');

select throws_ok(
  $$ insert into public.agent_sessions (user_a, user_b, engine_name, engine_version)
     values ('22222222-2222-2222-2222-222222222222', '11111111-1111-1111-1111-111111111111', 'mock', '0.1.0') $$,
  '23505', null,
  '同じペアは順序を入れ替えても再会話できない'
);

set local role authenticated;
set local request.jwt.claims to '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}';
select is((select count(*) from public.agent_sessions), 0::bigint, '提案前は当事者でも会話が見えない');
select is((select count(*) from public.agent_messages), 0::bigint, '提案前は会話ログが見えない');
reset role;

insert into public.proposals (id, session_id, user_id, counterpart_id, expires_at) values
  ('bbbbbbbb-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000001',
   '11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222222', now() + interval '72 hours');

set local role authenticated;
set local request.jwt.claims to '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}';
select is((select count(*) from public.agent_sessions), 1::bigint, '提案後は当事者（A）に会話が見える');
select is((select count(*) from public.agent_messages), 2::bigint, '提案後は当事者（A）に会話ログが見える');
select is(
  (select array_agg(side::text) from public.agent_judgments),
  array['a'],
  'A に見える判定は自分側（a）だけ'
);
select is((select count(*) from public.proposals), 1::bigint, 'A は自分宛ての提案を読める');
select throws_ok(
  $$ update public.proposals set status = 'accepted' $$,
  '42501', null,
  '提案への回答は API 経由のみ（直接は更新できない）'
);
reset role;

set local role authenticated;
set local request.jwt.claims to '{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated"}';
select is((select count(*) from public.agent_sessions), 0::bigint, 'B には自分宛ての提案がまだないので会話が見えない');
select is((select count(*) from public.proposals), 0::bigint, 'B は A 宛ての提案を読めない');
reset role;

set local role authenticated;
set local request.jwt.claims to '{"sub":"33333333-3333-3333-3333-333333333333","role":"authenticated"}';
select is((select count(*) from public.agent_messages), 0::bigint, '当事者でない C には会話ログが見えない');
reset role;

-- -----------------------------------------------------------------------------
-- photos：本人と、提案中・マッチ中の相手（承認済みのみ）
-- -----------------------------------------------------------------------------
insert into public.photos (user_id, storage_path, review_status, reviewed_at) values
  ('22222222-2222-2222-2222-222222222222', '22222222-2222-2222-2222-222222222222/ok.jpg', 'approved', now()),
  ('22222222-2222-2222-2222-222222222222', '22222222-2222-2222-2222-222222222222/wait.jpg', 'pending', null);

set local role authenticated;
set local request.jwt.claims to '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}';
select is(
  (select array_agg(storage_path) from public.photos),
  array['22222222-2222-2222-2222-222222222222/ok.jpg'],
  '提案中の A には B の承認済み写真だけが見える'
);
select throws_ok(
  $$ insert into public.photos (user_id, storage_path) values
     ('11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222222/steal.jpg') $$,
  '42501', null,
  'A は他人のフォルダのパスで写真を登録できない'
);
select throws_ok(
  $$ insert into public.photos (user_id, storage_path, review_status) values
     ('11111111-1111-1111-1111-111111111111', '11111111-1111-1111-1111-111111111111/me.jpg', 'approved') $$,
  '42501', null,
  'A は審査状態を指定して写真を登録できない'
);
reset role;

set local role authenticated;
set local request.jwt.claims to '{"sub":"33333333-3333-3333-3333-333333333333","role":"authenticated"}';
select is((select count(*) from public.photos), 0::bigint, '関係のない C には B の写真が見えない');
reset role;

-- -----------------------------------------------------------------------------
-- matches / messages：当事者のみ。送信は成立中のマッチだけ
-- -----------------------------------------------------------------------------
insert into public.matches (id, user_a, user_b, session_id) values
  ('cccccccc-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111',
   '22222222-2222-2222-2222-222222222222', 'aaaaaaaa-0000-0000-0000-000000000001');

set local role authenticated;
set local request.jwt.claims to '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}';
select lives_ok(
  $$ insert into public.messages (match_id, sender_id, body)
     values ('cccccccc-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', 'よろしくお願いします') $$,
  'A は成立中のマッチでメッセージを送れる'
);
select throws_ok(
  $$ insert into public.messages (match_id, sender_id, body)
     values ('cccccccc-0000-0000-0000-000000000001', '22222222-2222-2222-2222-222222222222', 'なりすまし') $$,
  '42501', null,
  'A は B の名義で送れない'
);
reset role;

set local role authenticated;
set local request.jwt.claims to '{"sub":"33333333-3333-3333-3333-333333333333","role":"authenticated"}';
select is((select count(*) from public.messages), 0::bigint, '当事者でない C はメッセージを読めない');
select throws_ok(
  $$ insert into public.messages (match_id, sender_id, body)
     values ('cccccccc-0000-0000-0000-000000000001', '33333333-3333-3333-3333-333333333333', '割り込み') $$,
  '42501', null,
  '当事者でない C は送れない'
);
reset role;

-- 運営者もメッセージの中身は読めない（通信の秘密。通報時の確認はサーバー側で範囲を限って行う）
set local role authenticated;
set local request.jwt.claims to '{"sub":"99999999-9999-9999-9999-999999999999","role":"authenticated","aal":"aal2","app_metadata":{"role":"operator"}}';
select is((select count(*) from public.messages), 0::bigint, '運営者のロールでも RLS ではメッセージを読めない');
reset role;

update public.matches set status = 'closed', closed_at = now() where id = 'cccccccc-0000-0000-0000-000000000001';
set local role authenticated;
set local request.jwt.claims to '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}';
select throws_ok(
  $$ insert into public.messages (match_id, sender_id, body)
     values ('cccccccc-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', '閉じた後') $$,
  '42501', null,
  '閉じたマッチには送れない'
);
select is((select count(*) from public.messages), 1::bigint, '閉じたマッチでも過去のメッセージは当事者が読める');
reset role;

-- -----------------------------------------------------------------------------
-- reports / blocks：作成のみ（参照は管理画面のサーバーだけ。設計判断 152）
-- -----------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims to '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}';
select lives_ok(
  $$ insert into public.reports (reporter_id, reported_id, reason)
     values ('11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222222', '不適切な発言') $$,
  'A は提案の相手 B を通報できる'
);
select throws_ok(
  $$ insert into public.reports (reporter_id, reported_id, reason)
     values ('11111111-1111-1111-1111-111111111111', '33333333-3333-3333-3333-333333333333', '関係のない相手') $$,
  '42501', null,
  'A は関わりのない C を通報できない'
);
select is((select count(*) from public.reports), 0::bigint, 'A は自分の通報も一覧できない（参照は管理画面のサーバーだけ）');
select lives_ok(
  $$ insert into public.blocks (blocker_id, blocked_id)
     values ('11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222222') $$,
  'A は B をブロックできる'
);
select is((select count(*) from public.blocks), 0::bigint, 'A はブロック一覧を読めない（参照は管理画面のサーバーだけ）');
reset role;

set local role authenticated;
set local request.jwt.claims to '{"sub":"99999999-9999-9999-9999-999999999999","role":"authenticated","aal":"aal2","app_metadata":{"role":"operator"}}';
-- ローカルで E2E のデータが残っていても結果が変わらないよう、このテストの利用者の行だけを数える
select is(
  (select count(*) from public.reports where reporter_id = '11111111-1111-1111-1111-111111111111'),
  0::bigint,
  '運営者のトークンでも、通報は読めない（管理画面のサーバーだけが読む。設計判断 152）'
);
select is(
  (select count(*) from public.blocks where blocker_id = '11111111-1111-1111-1111-111111111111'),
  0::bigint,
  '運営者のトークンでも、ブロックは読めない'
);
reset role;
select is(
  (select count(*) from public.reports where reporter_id = '11111111-1111-1111-1111-111111111111')
    + (select count(*) from public.blocks where blocker_id = '11111111-1111-1111-1111-111111111111'),
  2::bigint,
  '通報とブロックは作られている（見えないのはポリシーのため）'
);

-- -----------------------------------------------------------------------------
-- サーバー専用の関数は利用者から呼べない
-- -----------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims to '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}';
select throws_ok(
  $$ select public.consume_rate_limit('x', 1, 60) $$,
  '42501', null,
  '利用者は回数制限の関数を直接呼べない'
);
select throws_ok(
  $$ select * from public.review_age_verification(gen_random_uuid(), gen_random_uuid(), 'approved') $$,
  '42501', null,
  '利用者は年齢確認の審査関数を呼べない'
);
select throws_ok(
  $$ select * from public.get_user_emails(array['22222222-2222-2222-2222-222222222222'::uuid]) $$,
  '42501', null,
  '利用者は他人のメールアドレスを引けない'
);
select throws_ok(
  $$ select * from public.purge_user_data('22222222-2222-2222-2222-222222222222') $$,
  '42501', null,
  '利用者は他人のデータを削除できない'
);
reset role;

-- -----------------------------------------------------------------------------
-- Storage：自分のフォルダにだけアップロードできる
-- -----------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims to '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}';
select lives_ok(
  $$ insert into storage.objects (bucket_id, name, owner_id)
     values ('id-documents', '11111111-1111-1111-1111-111111111111/doc.jpg', '11111111-1111-1111-1111-111111111111') $$,
  'A は id-documents の自分のフォルダにアップロードできる'
);
select throws_ok(
  $$ insert into storage.objects (bucket_id, name, owner_id)
     values ('id-documents', '22222222-2222-2222-2222-222222222222/doc.jpg', '11111111-1111-1111-1111-111111111111') $$,
  '42501', null,
  'A は他人のフォルダにアップロードできない'
);
select is(
  (select count(*) from storage.objects where bucket_id = 'id-documents'),
  0::bigint,
  '身分証の画像は本人も読めない（審査は運営が署名URLで行う）'
);
reset role;

select * from finish();
rollback;
