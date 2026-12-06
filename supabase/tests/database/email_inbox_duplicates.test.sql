-- 同じメールの受信箱での二重登録を止める（設計判断 185）
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

-- -----------------------------------------------------------------------------
-- 受信箱の鍵：同じ受信箱に届くメールアドレスどうしで同じになる
-- -----------------------------------------------------------------------------
select is(private.email_inbox_key(' Taro+Sakini@Gmail.com '), 'taro@gmail.com',
  '小文字にそろえ、前後の空白と「+」から後ろを外す');
select is(private.email_inbox_key('t.a.ro@googlemail.com'), 'taro@gmail.com',
  'Gmail は「.」を外し、googlemail.com は gmail.com と同じ');
select is(private.email_inbox_key('ta.ro+x@example.co.jp'), 'ta.ro@example.co.jp',
  'Gmail でなければ「.」は外さない（別の受信箱のことがある）');
select is(private.email_inbox_key('taro..x@docomo.ne.jp'), 'taro..x@docomo.ne.jp',
  '携帯電話のメールアドレスの「.」の続きもそのまま');
select is(private.email_inbox_key('+abc@example.com'), '+abc@example.com',
  '先頭の「+」は外さない（何も残らなくなるため）');
select is(private.email_inbox_key('"a@b"@example.com'), '"a@b"@example.com',
  '最後の @ で分ける');
select ok(private.email_inbox_key('no-at-sign') is null, '@ のないもの（退会で置き換わったメールアドレス）は null');
select ok(private.email_inbox_key('') is null and private.email_inbox_key(null) is null, '空と null は null');
select ok(private.email_inbox_key('...@gmail.com') is null, 'Gmail の「.」だけのものは null');

-- -----------------------------------------------------------------------------
-- 利用者（確かめた時刻が早い順に、t1 < t2 < t3）
-- -----------------------------------------------------------------------------
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                        raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000', id::uuid, 'authenticated', 'authenticated', email, '',
       confirmed::timestamptz, app::jsonb, '{}', now(), now()
from (values
  -- 前からいる人と、同じ受信箱の別名で後からログインした人・コードを受け取れていない人
  ('5d000000-0000-0000-0000-000000000001', 'taro@gmail.com', '2026-01-01', '{"provider":"email"}'),
  ('5d000000-0000-0000-0000-000000000002', 't.a.ro+2@gmail.com', '2026-01-02', '{"provider":"email"}'),
  ('5d000000-0000-0000-0000-000000000003', 'taro+3@gmail.com', null, '{"provider":"email"}'),
  -- 他人が別名を先に入れただけ（コードを受け取れていない）で、本人が後から登録する
  ('5d000000-0000-0000-0000-000000000011', 'hanako+x@example.com', null, '{"provider":"email"}'),
  ('5d000000-0000-0000-0000-000000000012', 'hanako@example.com', '2026-01-02', '{"provider":"email"}'),
  -- 前のアカウントが利用停止
  ('5d000000-0000-0000-0000-000000000021', 'jiro@example.com', '2026-01-01', '{"provider":"email"}'),
  ('5d000000-0000-0000-0000-000000000022', 'jiro+2@example.com', '2026-01-02', '{"provider":"email"}'),
  -- 前のアカウントが退会済み
  ('5d000000-0000-0000-0000-000000000031', 'saburo@example.com', '2026-01-01', '{"provider":"email"}'),
  ('5d000000-0000-0000-0000-000000000032', 'saburo+1@example.com', '2026-01-02', '{"provider":"email"}'),
  -- 審査用・架空のお相手（同じ受信箱）と、オーナーのテスト用・オーナーの利用者のアカウント
  ('5d000000-0000-0000-0000-000000000041', 'review+counterpart@example.org', '2026-01-01', '{"provider":"email"}'),
  ('5d000000-0000-0000-0000-000000000042', 'review@example.org', '2026-01-02', '{"provider":"email"}'),
  ('5d000000-0000-0000-0000-000000000043', 'owner+t1@gmail.com', '2026-01-01', '{"provider":"email"}'),
  ('5d000000-0000-0000-0000-000000000044', 'owner@gmail.com', '2026-01-02', '{"provider":"email"}'),
  -- 運営者と、同じ受信箱の利用者のアカウント
  ('5d000000-0000-0000-0000-000000000051', 'op@example.net', '2026-01-01', '{"provider":"email","role":"operator"}'),
  ('5d000000-0000-0000-0000-000000000052', 'op+me@example.net', '2026-01-02', '{"provider":"email"}'),
  -- 同じ時刻に確かめた2人（ID の小さい方を先とする）
  ('5d000000-0000-0000-0000-000000000061', 'shiro@example.com', '2026-01-01', '{"provider":"email"}'),
  ('5d000000-0000-0000-0000-000000000062', 'shiro+b@example.com', '2026-01-01', '{"provider":"email"}')
) as u(id, email, confirmed, app);

update public.profiles set status = 'banned' where user_id = '5d000000-0000-0000-0000-000000000021';
update public.profiles set status = 'deleted' where user_id = '5d000000-0000-0000-0000-000000000031';
insert into public.review_accounts (user_id, role) values
  ('5d000000-0000-0000-0000-000000000041', 'counterpart'),
  ('5d000000-0000-0000-0000-000000000042', 'reviewer'),
  ('5d000000-0000-0000-0000-000000000043', 'tester');

select is(
  (select inbox_key from private.user_email_keys where user_id = '5d000000-0000-0000-0000-000000000002'),
  'taro@gmail.com',
  '登録したときに、受信箱の鍵を記録する'
);

-- ログインした本人として呼ぶ
create function pg_temp.duplicate_of(p_user uuid) returns text language plpgsql as $$
declare
  v_result text;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  set local role authenticated;
  v_result := public.my_duplicate_account();
  reset role;
  return v_result;
end;
$$;
grant execute on function pg_temp.duplicate_of(uuid) to authenticated;

select ok(pg_temp.duplicate_of('5d000000-0000-0000-0000-000000000001') is null,
  '先にログインした人は、そのまま使える');
select is(pg_temp.duplicate_of('5d000000-0000-0000-0000-000000000002'), 'registered',
  '同じ受信箱で後からログインした人は「すでに登録されています」（Gmail の「.」と「+」の違いだけ）');
select is(pg_temp.duplicate_of('5d000000-0000-0000-0000-000000000003'), 'registered',
  'メールアドレスを確かめる前でも、後から来た人は止める');
select ok(pg_temp.duplicate_of('5d000000-0000-0000-0000-000000000012') is null,
  'コードを受け取れていない別名（他人が入れただけ）は数えない（他人に登録を邪魔させない）');
select is(pg_temp.duplicate_of('5d000000-0000-0000-0000-000000000022'), 'unavailable',
  '前のアカウントが利用停止なら「ご利用いただけません」');
select ok(pg_temp.duplicate_of('5d000000-0000-0000-0000-000000000032') is null,
  '前のアカウントが退会済みなら、別名でも登録し直せる');
select ok(pg_temp.duplicate_of('5d000000-0000-0000-0000-000000000042') is null,
  '審査用アカウントは、架空のお相手と同じ受信箱でも止めない');
select ok(pg_temp.duplicate_of('5d000000-0000-0000-0000-000000000044') is null,
  'オーナーのテスト用アカウントは、同じ受信箱の利用者を止めない');
select ok(pg_temp.duplicate_of('5d000000-0000-0000-0000-000000000052') is null,
  '運営者のアカウントは、同じ受信箱の利用者を止めない');
select ok(pg_temp.duplicate_of('5d000000-0000-0000-0000-000000000061') is null
          and pg_temp.duplicate_of('5d000000-0000-0000-0000-000000000062') = 'registered',
  '同じ時刻に確かめた2人は、片方だけ止める');

-- 前のアカウントのうち1つでも利用できれば「すでに登録されています」
update public.profiles set status = 'active' where user_id = '5d000000-0000-0000-0000-000000000031';
update auth.users set email = 'jiro+0@example.com', email_confirmed_at = '2025-12-31'
where id = '5d000000-0000-0000-0000-000000000031';
select is(pg_temp.duplicate_of('5d000000-0000-0000-0000-000000000022'), 'registered',
  '前のアカウントに利用停止と利用中があれば、利用中のほうでログインしてもらう');

-- メールアドレスを変えたら、受信箱の鍵も変わる
update auth.users set email = 'taro2@example.com' where id = '5d000000-0000-0000-0000-000000000002';
select is(
  (select inbox_key from private.user_email_keys where user_id = '5d000000-0000-0000-0000-000000000002'),
  'taro2@example.com',
  'メールアドレスを変えたら、受信箱の鍵を書き直す'
);
select ok(pg_temp.duplicate_of('5d000000-0000-0000-0000-000000000002') is null,
  '別の受信箱に変えたら、止めない');

-- 退会（auth.users の論理削除でメールアドレスが置き換わる）で、受信箱の鍵は消える
update auth.users set email = 'Zm9vYmFyYmF6cXV4', deleted_at = now()
where id = '5d000000-0000-0000-0000-000000000001';
select ok(
  not exists (select 1 from private.user_email_keys where user_id = '5d000000-0000-0000-0000-000000000001'),
  '退会でメールアドレスが置き換わったら、受信箱の鍵を消す'
);
select ok(pg_temp.duplicate_of('5d000000-0000-0000-0000-000000000003') is null,
  '前のアカウントが退会したら、別名のアカウントは止めない');

-- -----------------------------------------------------------------------------
-- メールアドレスのない人（LINE・X などのログイン。設計判断 211）：ログインの後でメールアドレスを登録する
-- -----------------------------------------------------------------------------
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                        raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
values ('00000000-0000-0000-0000-000000000000', '5d000000-0000-0000-0000-000000000071', 'authenticated',
        'authenticated', null, '', null, '{"provider":"custom:line"}', '{}', now(), now());
select ok(exists (select 1 from public.profiles where user_id = '5d000000-0000-0000-0000-000000000071'),
  'メールアドレスのない人も、プロフィールを作る');
select ok(
  not exists (select 1 from private.user_email_keys where user_id = '5d000000-0000-0000-0000-000000000071'),
  'メールアドレスのない人には、受信箱の鍵を記録しない'
);
select ok(pg_temp.duplicate_of('5d000000-0000-0000-0000-000000000071') is null,
  'メールアドレスのない人は、二重登録として止めない（登録の画面へ進む）');

-- 確認のメールのボタンで登録が済むと、メールアドレスと確かめた時刻が入る
update auth.users set email = 'Hanako+LINE@example.com', email_confirmed_at = now()
where id = '5d000000-0000-0000-0000-000000000071';
select is(
  (select inbox_key from private.user_email_keys where user_id = '5d000000-0000-0000-0000-000000000071'),
  'hanako@example.com',
  'メールアドレスを登録したら、受信箱の鍵を記録する'
);
select is(pg_temp.duplicate_of('5d000000-0000-0000-0000-000000000071'), 'registered',
  '登録したメールアドレスが、前からいる人と同じ受信箱なら「すでに登録されています」');
select ok(pg_temp.duplicate_of('5d000000-0000-0000-0000-000000000012') is null,
  '前からいる人は、後から同じ受信箱のメールアドレスを登録した人がいても止めない');

-- -----------------------------------------------------------------------------
-- 権限
-- -----------------------------------------------------------------------------
select ok(not has_function_privilege('anon', 'public.my_duplicate_account()', 'execute'),
  'ログインしていない人は呼べない');
select ok(has_function_privilege('authenticated', 'public.my_duplicate_account()', 'execute'),
  'ログインした人は、本人の分だけ呼べる');
set local role authenticated;
select throws_ok(
  $$ select * from private.user_email_keys $$,
  '42501', null,
  '利用者は受信箱の鍵を読めない'
);
reset role;

select * from finish();
rollback;
