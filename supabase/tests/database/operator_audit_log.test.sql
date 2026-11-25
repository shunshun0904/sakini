-- 運営者の操作の記録（設計判断 85）：利用者は読めず書けない。運営（service role）は書いて読めるが、
-- 書き換え・削除はできない（追記だけ）
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                        raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
values ('00000000-0000-0000-0000-000000000000', 'a0d10000-0000-0000-0000-000000000001', 'authenticated',
        'authenticated', 'audit-user@example.com', '', now(),
        '{"provider":"email","providers":["email"]}', '{}', now(), now());

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"a0d10000-0000-0000-0000-000000000001","role":"authenticated"}', true);
select throws_ok($$select * from public.operator_audit_log$$, '42501', null, '利用者は記録を読めない');
select throws_ok(
  $$insert into public.operator_audit_log (action) values ('view_report')$$,
  '42501', null, '利用者は記録を書けない'
);
reset role;

set local role service_role;
select lives_ok(
  $$insert into public.operator_audit_log (action, target_type, target_id, target_user_id, detail)
    values ('view_age_documents', 'age_verification', 'v1', 'a0d10000-0000-0000-0000-000000000001',
            '{"count": 1}')$$,
  '運営（service role）は記録を書ける'
);
select is(
  (select count(*)::int from public.operator_audit_log
   where target_user_id = 'a0d10000-0000-0000-0000-000000000001'),
  1,
  '運営は記録を読める'
);
select throws_ok(
  $$update public.operator_audit_log set action = 'x'
    where target_user_id = 'a0d10000-0000-0000-0000-000000000001'$$,
  '42501', null, '運営でも書き換えられない（追記だけ）'
);
select throws_ok(
  $$delete from public.operator_audit_log
    where target_user_id = 'a0d10000-0000-0000-0000-000000000001'$$,
  '42501', null, '運営でも消せない（追記だけ）'
);
reset role;

-- 退会などで利用者が消えても、記録は残る（誰の記録かだけが消える）
delete from auth.users where id = 'a0d10000-0000-0000-0000-000000000001';
select is(
  (select count(*)::int from public.operator_audit_log
   where action = 'view_age_documents' and target_id = 'v1' and target_user_id is null),
  1,
  '利用者が消えても、記録は残る'
);

select * from finish();
rollback;
