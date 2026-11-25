-- 判定と紹介の偏りの確認（設計判断 95）：判定された側の性別・年代・都道府県ごとに数える。
-- 審査用アカウントは数えない。運営の画面（service role）だけが使う
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

-- 基準の時刻：2026-12-09 12時（日本時間）
select set_config('test.now', '2026-12-09 12:00:00+09', true);

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                        raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000', id::uuid, 'authenticated', 'authenticated', email, '', now(),
       '{"provider":"email","providers":["email"]}', '{}', now(), now()
from (values
  ('7d000001-0000-0000-0000-000000000001', 'bias-f28@example.com'),
  ('7d000002-0000-0000-0000-000000000002', 'bias-m33@example.com'),
  ('7d000003-0000-0000-0000-000000000003', 'bias-m41@example.com'),
  ('7d000004-0000-0000-0000-000000000004', 'bias-review@example.com')
) as u(id, email);

-- 女性 28歳・沖縄、男性 33歳・鹿児島、男性 41歳・北海道（利用中でない）、審査用の女性 28歳・沖縄
-- （ほかのテストのデータと混ざらないよう、ほかで使わない都道府県にする）
update public.profiles p
set gender = v.gender::public.gender, birth_date = v.birth::date, prefecture = v.pref, status = v.status::public.profile_status,
    age_verified_at = '2026-11-01 00:00:00+09'
from (values
  ('7d000001-0000-0000-0000-000000000001', 'female', '1998-06-01', '47', 'active'),
  ('7d000002-0000-0000-0000-000000000002', 'male', '1993-01-15', '46', 'active'),
  ('7d000003-0000-0000-0000-000000000003', 'male', '1985-03-03', '01', 'paused'),
  ('7d000004-0000-0000-0000-000000000004', 'female', '1998-06-01', '47', 'active')
) as v(id, gender, birth, pref, status)
where p.user_id = v.id::uuid;
insert into public.review_accounts (user_id, role) values ('7d000004-0000-0000-0000-000000000004', 'reviewer');

-- 会話1（期間内）：女性と男性33。女性の AI は男性を ok（0.8）、男性の AI は女性を ng（0.4）
-- 会話2（期間内）：女性と男性41。女性の AI は男性41を ng（0.2）、男性41の AI は女性を ok（0.7）
-- 会話3（期間の前）：女性と審査用。数えない
-- 会話4（期間内）：男性33と審査用。審査用アカウントが関わる会話と紹介は、どちらの側でも数えない
insert into public.agent_sessions (id, user_a, user_b, engine_name, engine_version, status, created_at)
values
  ('7d5e0001-0000-0000-0000-000000000001', '7d000001-0000-0000-0000-000000000001',
   '7d000002-0000-0000-0000-000000000002', 'mock', 'test', 'done', '2026-12-05 21:00:00+09'),
  ('7d5e0002-0000-0000-0000-000000000002', '7d000001-0000-0000-0000-000000000001',
   '7d000003-0000-0000-0000-000000000003', 'mock', 'test', 'done', '2026-12-06 21:00:00+09'),
  ('7d5e0003-0000-0000-0000-000000000003', '7d000001-0000-0000-0000-000000000001',
   '7d000004-0000-0000-0000-000000000004', 'mock', 'test', 'done', '2026-10-01 21:00:00+09'),
  ('7d5e0004-0000-0000-0000-000000000004', '7d000004-0000-0000-0000-000000000004',
   '7d000002-0000-0000-0000-000000000002', 'mock', 'test', 'done', '2026-12-07 21:00:00+09');
insert into public.agent_judgments (session_id, side, decision, score, reasons)
values
  ('7d5e0001-0000-0000-0000-000000000001', 'a', 'ok', 0.8, '[]'),
  ('7d5e0001-0000-0000-0000-000000000001', 'b', 'ng', 0.4, '[]'),
  ('7d5e0002-0000-0000-0000-000000000002', 'a', 'ng', 0.2, '[]'),
  ('7d5e0002-0000-0000-0000-000000000002', 'b', 'ok', 0.7, '[]'),
  ('7d5e0003-0000-0000-0000-000000000003', 'a', 'ok', 0.9, '[]'),
  ('7d5e0003-0000-0000-0000-000000000003', 'b', 'ok', 0.9, '[]'),
  ('7d5e0004-0000-0000-0000-000000000004', 'a', 'ok', 0.75, '[]'),
  ('7d5e0004-0000-0000-0000-000000000004', 'b', 'ok', 0.6, '[]');

-- 紹介：会話4の分（審査用アカウントが関わるので数えない）
insert into public.proposals (session_id, user_id, counterpart_id, expires_at, created_at)
values
  ('7d5e0004-0000-0000-0000-000000000004', '7d000002-0000-0000-0000-000000000002',
   '7d000004-0000-0000-0000-000000000004', '2026-12-10 21:00:00+09', '2026-12-07 21:30:00+09'),
  ('7d5e0004-0000-0000-0000-000000000004', '7d000004-0000-0000-0000-000000000004',
   '7d000002-0000-0000-0000-000000000002', '2026-12-10 21:00:00+09', '2026-12-07 21:30:00+09');

create temp table bias on commit drop as
select * from public.admin_judgment_bias(30, current_setting('test.now')::timestamptz)
where prefecture in ('47', '46', '01');

select results_eq(
  $$select gender, age_band, prefecture, judged, judged_ok, score_sum::numeric(5,2), members, proposals
    from bias order by gender, age_band$$,
  $$values ('female'::text, '25-29'::text, '47'::text, 2, 1, 1.10::numeric(5,2), 1, 0),
           ('male', '30-34', '46', 1, 1, 0.80, 1, 0),
           ('male', '40-44', '01', 1, 0, 0.20, 0, 0)$$,
  '判定された側の性別・年代・都道府県ごとに、判定と OK の数・点数の合計・利用中の人・届いた紹介を数える（期間の前と、審査用アカウントが関わるものは数えない）'
);

set local role authenticated;
set local request.jwt.claims to '{"sub":"7d000001-0000-0000-0000-000000000001","role":"authenticated"}';
select throws_ok($$select * from public.admin_judgment_bias()$$, '42501', null, '利用者は呼べない');
reset role;

select * from finish();
rollback;
