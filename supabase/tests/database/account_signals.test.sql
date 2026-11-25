-- 不正な複数アカウントを見つける（設計判断 100）：端末と通信元の鍵付きハッシュを残し、
-- 紹介した人と分け合う招待は特典を止める。運営が渡すか取り消す。退会で消し、長く使われなければ消す
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                        raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000', id::uuid, 'authenticated', 'authenticated', email, '', now(),
       '{"provider":"email","providers":["email"]}', '{}', now(), now()
from (values
  ('7f000001-0000-0000-0000-000000000001', 'signal-inviter@example.com'),
  ('7f000002-0000-0000-0000-000000000002', 'signal-device@example.com'),
  ('7f000003-0000-0000-0000-000000000003', 'signal-ip@example.com'),
  ('7f000004-0000-0000-0000-000000000004', 'signal-clean@example.com')
) as u(id, email);
update public.profiles set status = 'active', gender = 'male'
where user_id in (select id from auth.users where email like 'signal-%@example.com');

-- A が B・C・D を招待した
insert into public.referrals (invitee_id, inviter_id)
select id::uuid, '7f000001-0000-0000-0000-000000000001'
from (values ('7f000002-0000-0000-0000-000000000002'), ('7f000003-0000-0000-0000-000000000003'),
             ('7f000004-0000-0000-0000-000000000004')) as v(id);

-- A と B は同じ端末、A と C は同じ通信元、D は別々
select public.record_account_signal('7f000001-0000-0000-0000-000000000001', 'device', repeat('a', 64));
select public.record_account_signal('7f000001-0000-0000-0000-000000000001', 'device', repeat('a', 64));
select public.record_account_signal('7f000001-0000-0000-0000-000000000001', 'ip', repeat('1', 64));
select public.record_account_signal('7f000002-0000-0000-0000-000000000002', 'device', repeat('a', 64));
select public.record_account_signal('7f000003-0000-0000-0000-000000000003', 'ip', repeat('1', 64));
select public.record_account_signal('7f000004-0000-0000-0000-000000000004', 'device', repeat('d', 64));
select public.record_account_signal('7f000004-0000-0000-0000-000000000004', 'ip', repeat('4', 64));

select is(
  (select seen_count from public.account_signals
   where user_id = '7f000001-0000-0000-0000-000000000001' and kind = 'device'),
  2,
  '同じ端末をもう一度記録すると、回数を数える（行は増やさない）'
);
select throws_ok(
  $$select public.record_account_signal('7f000004-0000-0000-0000-000000000004', 'ip', '192.0.2.1')$$,
  '23514',
  null,
  'ハッシュでない値（生の IP アドレスなど）は残せない'
);

-- 年齢確認が承認されると紹介が成立する。分け合っていたら止める
update public.profiles set age_verified_at = now()
where user_id in ('7f000002-0000-0000-0000-000000000002', '7f000003-0000-0000-0000-000000000003',
                  '7f000004-0000-0000-0000-000000000004');

select results_eq(
  $$select invitee_id::text, status, coalesce(held_reason, '') from public.referrals
    where inviter_id = '7f000001-0000-0000-0000-000000000001' order by invitee_id$$,
  $$values ('7f000002-0000-0000-0000-000000000002', 'held', 'device'),
           ('7f000003-0000-0000-0000-000000000003', 'held', 'ip'),
           ('7f000004-0000-0000-0000-000000000004', 'qualified', '')$$,
  '紹介した人と端末か通信元を分け合う招待は止め（理由を残す）、分け合わない招待は成立する'
);
select is(
  (select count(*)::int from public.referral_rewards
   where invitee_id in ('7f000002-0000-0000-0000-000000000002', '7f000003-0000-0000-0000-000000000003')),
  0,
  '止めた紹介の特典は、まだ渡さない'
);

select ok(
  exists (select 1 from public.admin_shared_signals(90)
          where kind = 'device'
            and user_ids @> array['7f000001-0000-0000-0000-000000000001', '7f000002-0000-0000-0000-000000000002']::uuid[]),
  '運営の画面に、同じ端末を使う別々のアカウントが出る'
);

-- 運営が確かめて渡す・取り消す
select is(
  public.admin_release_referral('7f000002-0000-0000-0000-000000000002'),
  'qualified',
  '運営が渡すと決めた紹介は成立する'
);
select is(
  (select count(*)::int from public.referral_rewards where invitee_id = '7f000002-0000-0000-0000-000000000002'),
  2,
  '渡すと、招待した人と招待された人の両方に特典が付く'
);
select ok(public.admin_cancel_referral('7f000003-0000-0000-0000-000000000003'), '運営が取り消せる');
select is(
  (select status from public.referrals where invitee_id = '7f000003-0000-0000-0000-000000000003'),
  'canceled',
  '取り消した紹介は canceled'
);
select is(
  public.admin_release_referral('7f000003-0000-0000-0000-000000000003'),
  null,
  '止めていない紹介は渡せない'
);

-- 退会で消し、長く使われなければ消す
select public.purge_user_data('7f000002-0000-0000-0000-000000000002');
select is(
  (select count(*)::int from public.account_signals where user_id = '7f000002-0000-0000-0000-000000000002'),
  0,
  '退会すると、端末と通信元の記録を消す'
);
update public.account_signals set last_seen_at = now() - interval '200 days'
where user_id = '7f000004-0000-0000-0000-000000000004' and kind = 'ip';
select ok(public.prune_account_signals(180) >= 1, '180日使われなかった記録を消す');
select is(
  (select count(*)::int from public.account_signals where user_id = '7f000004-0000-0000-0000-000000000004'),
  1,
  '最近使った記録は残す'
);

-- 利用者は読めず、書けない
set local role authenticated;
set local request.jwt.claims to '{"sub":"7f000004-0000-0000-0000-000000000004","role":"authenticated"}';
select throws_ok($$select * from public.account_signals$$, '42501', null, '利用者は記録を読めない');
select throws_ok(
  $$select public.record_account_signal('7f000004-0000-0000-0000-000000000004', 'device', repeat('e', 64))$$,
  '42501',
  null,
  '利用者は記録を書けない'
);
select throws_ok($$select * from public.admin_shared_signals()$$, '42501', null, '利用者は運営の画面の関数を呼べない');
reset role;

select * from finish();
rollback;
