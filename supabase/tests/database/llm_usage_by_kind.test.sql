-- AI の費用の内訳（設計判断 98）：日次バッチの会話の、呼び出しの種類ごとのトークン数。
-- 種類ごとの記録（by_kind）がない前の会話は unknown に数える。運営の画面（service role）だけが使う
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

-- 基準の時刻：2027-01-20 12時（日本時間）。ほかのテストのデータと混ざらないよう、先の日付にする
select set_config('test.now', '2027-01-20 12:00:00+09', true);

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                        raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000', id::uuid, 'authenticated', 'authenticated', email, '', now(),
       '{"provider":"email","providers":["email"]}', '{}', now(), now()
from (values
  ('7e000001-0000-0000-0000-000000000001', 'usage-a@example.com'),
  ('7e000002-0000-0000-0000-000000000002', 'usage-b@example.com'),
  ('7e000003-0000-0000-0000-000000000003', 'usage-c@example.com'),
  ('7e000004-0000-0000-0000-000000000004', 'usage-d@example.com')
) as u(id, email);

-- 会話1（期間内・完了）：種類ごとの記録あり
-- 会話2（期間内・失敗）：種類ごとの記録あり（判定の前に止まった）
-- 会話3（期間内・完了）：前の版の記録（種類ごとの数がない）
-- 会話4（期間の前）と会話5（待ち）は数えない
insert into public.agent_sessions (id, user_a, user_b, engine_name, engine_version, status, run_date, token_usage)
values
  ('7e5e0001-0000-0000-0000-000000000001', '7e000001-0000-0000-0000-000000000001',
   '7e000002-0000-0000-0000-000000000002', 'simple', 'test', 'done', '2027-01-19',
   '{"input_tokens": 1100, "output_tokens": 340, "cache_creation_input_tokens": 500, "cache_read_input_tokens": 1800,
     "by_kind": {
       "agent": {"input_tokens": 100, "output_tokens": 300, "cache_creation_input_tokens": 500, "cache_read_input_tokens": 1800, "llm_calls": 12},
       "judge": {"input_tokens": 1000, "output_tokens": 40, "cache_creation_input_tokens": 0, "cache_read_input_tokens": 0, "llm_calls": 2}}}'),
  ('7e5e0002-0000-0000-0000-000000000002', '7e000001-0000-0000-0000-000000000001',
   '7e000003-0000-0000-0000-000000000003', 'simple', 'test', 'failed', '2027-01-18',
   '{"input_tokens": 50, "output_tokens": 100, "cache_creation_input_tokens": 200, "cache_read_input_tokens": 600,
     "by_kind": {
       "agent": {"input_tokens": 50, "output_tokens": 100, "cache_creation_input_tokens": 200, "cache_read_input_tokens": 600, "llm_calls": 5}}}'),
  ('7e5e0003-0000-0000-0000-000000000003', '7e000002-0000-0000-0000-000000000002',
   '7e000003-0000-0000-0000-000000000003', 'simple', 'test', 'done', '2027-01-10',
   '{"input_tokens": 3000, "output_tokens": 400, "cache_creation_input_tokens": 700, "cache_read_input_tokens": 2000, "llm_calls": 14}'),
  ('7e5e0004-0000-0000-0000-000000000004', '7e000003-0000-0000-0000-000000000003',
   '7e000004-0000-0000-0000-000000000004', 'simple', 'test', 'done', '2026-11-01',
   '{"input_tokens": 9999, "output_tokens": 9999, "by_kind": {"agent": {"input_tokens": 9999}}}'),
  ('7e5e0005-0000-0000-0000-000000000005', '7e000002-0000-0000-0000-000000000002',
   '7e000004-0000-0000-0000-000000000004', 'simple', 'test', 'queued', '2027-01-19', '{}');

select results_eq(
  $$select kind, sessions, llm_calls, input_tokens, output_tokens, cache_write_tokens, cache_read_tokens
    from public.admin_llm_usage_by_kind(30, current_setting('test.now')::timestamptz)
    where kind in ('agent', 'judge', 'unknown')
      and sessions > 0$$,
  $$values ('agent'::text, 2, 17::bigint, 150::bigint, 400::bigint, 700::bigint, 2400::bigint),
           ('judge', 1, 2, 1000, 40, 0, 0),
           ('unknown', 1, 14, 3000, 400, 700, 2000)$$,
  '呼び出しの種類ごとに、会話の数・呼び出し・トークン数を数える（期間の前と、待ちの会話は数えない。前の版の記録は unknown）'
);

set local role authenticated;
set local request.jwt.claims to '{"sub":"7e000001-0000-0000-0000-000000000001","role":"authenticated"}';
select throws_ok($$select * from public.admin_llm_usage_by_kind()$$, '42501', null, '利用者は呼べない');
reset role;

select * from finish();
rollback;
