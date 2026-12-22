-- 条件に合う方と全員組み終えたか（設計判断 245）：本人の一覧の候補が空のときだけ true。
-- 一覧がまだない人・候補が残っている人・計算のあとに条件を直した人は false。ログインしていない人は呼べない
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                        raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000', id::uuid, 'authenticated', 'authenticated', email, '', now(),
       '{"provider":"email","providers":["email"]}', '{}', now(), now()
from (values
  ('e2450000-0000-0000-0000-000000000001', 'exhausted-a@example.com'),
  ('e2450000-0000-0000-0000-000000000002', 'exhausted-b@example.com'),
  ('e2450000-0000-0000-0000-000000000003', 'exhausted-c@example.com')
) as u(id, email);

-- A は候補が空、B は候補が残っている、C は一覧がまだない
insert into public.discover_lists (user_id, candidate_ids, computed_on, updated_at) values
  ('e2450000-0000-0000-0000-000000000001', '{}', current_date, now() - interval '1 hour'),
  ('e2450000-0000-0000-0000-000000000002', array['e2450000-0000-0000-0000-000000000003']::uuid[],
   current_date, now() - interval '1 hour');
insert into public.questionnaire_answers (user_id, question_id, answer, updated_at) values
  ('e2450000-0000-0000-0000-000000000001', 'partner_smoking', '"non_smoker_only"', now() - interval '2 hours'),
  ('e2450000-0000-0000-0000-000000000001', 'daily_pet', '"cat"', now());

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"e2450000-0000-0000-0000-000000000001","role":"authenticated"}', true);
select is(public.my_candidates_exhausted(), true, '候補が空なら true（条件でない答えを後から直しても変わらない）');
select set_config('request.jwt.claims', '{"sub":"e2450000-0000-0000-0000-000000000002","role":"authenticated"}', true);
select is(public.my_candidates_exhausted(), false, '候補が残っていれば false');
select set_config('request.jwt.claims', '{"sub":"e2450000-0000-0000-0000-000000000003","role":"authenticated"}', true);
select is(public.my_candidates_exhausted(), false, '一覧がまだなければ false');

reset role;
update public.questionnaire_answers set answer = '"any"'
where user_id = 'e2450000-0000-0000-0000-000000000001' and question_id = 'partner_smoking';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"e2450000-0000-0000-0000-000000000001","role":"authenticated"}', true);
select is(public.my_candidates_exhausted(), false, '条件を直したら、次の晩の計算まで false');

set local role anon;
select throws_ok($$ select public.my_candidates_exhausted() $$, '42501', null, 'ログインしていない人は呼べない');

reset role;
select * from finish();
rollback;
