-- サンプル会話が失敗した分を、1日3回に数えない（設計判断 166）。
-- 戻せるのは画面のサーバー（secret キー）だけで、本人は戻せない（戻せると上限の意味がなくなる）
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                        raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000', id::uuid, 'authenticated', 'authenticated', email, '', now(),
       '{"provider":"email","providers":["email"]}', '{}', now(), now()
from (values
  ('7f000000-0000-0000-0000-000000000001', 'refund-limit-1@example.com'),
  ('7f000000-0000-0000-0000-000000000002', 'refund-limit-2@example.com')
) as u(id, email);

-- -----------------------------------------------------------------------------
-- 本人が3回を使い切っても、本人は戻せない
-- -----------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"7f000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
select ok(public.consume_my_rate_limit('agentPreview'), 'サンプル会話の1回目は通る');
select ok(public.consume_my_rate_limit('agentPreview'), '2回目は通る');
select ok(public.consume_my_rate_limit('agentPreview'), '3回目は通る');
select ok(not public.consume_my_rate_limit('agentPreview'), '4回目は上限（24時間に3回）で止まる');
select throws_ok(
  $$ select public.refund_rate_limit('agentPreview', '7f000000-0000-0000-0000-000000000001') $$,
  '42501', null,
  '本人は、自分の回数を戻せない'
);
reset role;

set local role anon;
select throws_ok(
  $$ select public.refund_rate_limit('agentPreview', '7f000000-0000-0000-0000-000000000001') $$,
  '42501', null,
  'ログインしていない人も戻せない'
);
reset role;

-- -----------------------------------------------------------------------------
-- 画面のサーバーは、失敗した1回分を戻せる
-- -----------------------------------------------------------------------------
set local role service_role;
select ok(
  public.refund_rate_limit('agentPreview', '7f000000-0000-0000-0000-000000000001'),
  '失敗した1回分を戻す'
);
reset role;

select is(
  (select count(*)::int from private.rate_limit_events
   where key = 'agentPreview:7f000000-0000-0000-0000-000000000001'),
  2,
  '戻すのは1回分だけ'
);

set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"7f000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
select ok(public.consume_my_rate_limit('agentPreview'), '戻した分で、もう1回試せる');
select ok(not public.consume_my_rate_limit('agentPreview'), 'その次は、また上限で止まる');
reset role;

-- -----------------------------------------------------------------------------
-- 戻せる名前と利用者
-- -----------------------------------------------------------------------------
set local role service_role;
select throws_ok(
  $$ select public.refund_rate_limit('agentGenerate', '7f000000-0000-0000-0000-000000000001') $$,
  '22023', null,
  'サンプル会話のほかの回数（すぐの作り直しなど）は戻せない'
);
select throws_ok(
  $$ select public.refund_rate_limit('agentPreview', null) $$,
  '22023', null,
  '利用者を決めずには戻せない'
);
select ok(
  not public.refund_rate_limit('agentPreview', '7f000000-0000-0000-0000-000000000002'),
  '数えていない人には、戻すものがない（false）'
);
reset role;

-- -----------------------------------------------------------------------------
-- 戻すのは窓の中の最も新しい1回分（窓の外の分は、もともと数えていない）
-- -----------------------------------------------------------------------------
insert into private.rate_limit_events (key, created_at) values
  ('agentPreview:7f000000-0000-0000-0000-000000000002', now() - interval '2 days'),
  ('agentPreview:7f000000-0000-0000-0000-000000000002', now() - interval '3 hours'),
  ('agentPreview:7f000000-0000-0000-0000-000000000002', now() - interval '1 hour');

set local role service_role;
select ok(
  public.refund_rate_limit('agentPreview', '7f000000-0000-0000-0000-000000000002'),
  '窓の中の分を戻す'
);
reset role;

select results_eq(
  $$ select created_at from private.rate_limit_events
     where key = 'agentPreview:7f000000-0000-0000-0000-000000000002' order by created_at $$,
  $$ values (now() - interval '2 days'), (now() - interval '3 hours') $$,
  '最も新しい1回分（1時間前）だけを戻す'
);

set local role service_role;
select ok(
  public.refund_rate_limit('agentPreview', '7f000000-0000-0000-0000-000000000002'),
  '次に戻すのは3時間前の分'
);
select ok(
  not public.refund_rate_limit('agentPreview', '7f000000-0000-0000-0000-000000000002'),
  '窓（24時間）の外の分は戻さない'
);
reset role;

select * from finish();
rollback;
