-- 取りこぼしを防ぐお知らせ（設計判断 244）：返事の期限の24時間前・登録の途中・しばらく開いていない人を、
-- それぞれ決めた回数だけ取り出す。通知を止めた人・夜中・ブロックした相手・審査待ちの人には送らない。利用者は呼べない
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

-- 手元に残ったデータが混ざらないようにする（最後に rollback する）
update public.profiles set email_notifications = false, push_notifications = false;
delete from public.push_tokens;
update public.service_settings set value = '"live"'::jsonb where key = 'service_phase';

create function pg_temp.u(p integer) returns uuid language sql immutable as $$
  select ('7e244000-0000-4000-8000-0000000000' || lpad(p::text, 2, '0'))::uuid;
$$;
-- 日本時間の、今日の p_hour 時
create function pg_temp.at(p_hour integer) returns timestamptz language sql stable as $$
  select (((now() at time zone 'Asia/Tokyo')::date)::timestamp + make_interval(hours => p_hour)) at time zone 'Asia/Tokyo';
$$;

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                        raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000', pg_temp.u(n), 'authenticated', 'authenticated',
       'remind-' || n || '@example.com', '', now(), '{"provider":"email","providers":["email"]}', '{}', now(), now()
from generate_series(1, 20) n;

-- -----------------------------------------------------------------------------
-- 返事の期限の前：1 と、2〜7 の会話
-- -----------------------------------------------------------------------------
update public.profiles
set status = 'active', display_name = '期限' || right(user_id::text, 1), gender = 'female', seeking_gender = 'male',
    birth_date = '1995-01-01', prefecture = '13', consented_at = now(), terms_version = '2026-01-01',
    questionnaire_completed_at = now(), age_verified_at = now(), last_active_at = now()
where user_id in (select pg_temp.u(n) from generate_series(1, 7) n);
insert into public.agent_personas (user_id, version, persona_text, hard_constraints, style, is_active, generator_name, generator_version)
select pg_temp.u(n), 1, 'テスト', '{}', '{}', true, 'test', '1' from generate_series(1, 7) n;

create function pg_temp.talk(p_x integer, p_y integer, p_expires timestamptz, p_ended timestamptz)
returns uuid language plpgsql as $$
declare
  v_session uuid;
  v_id uuid;
begin
  insert into public.agent_sessions (user_a, user_b, persona_a_id, persona_b_id, engine_name, engine_version,
                                     status, attempt, run_date, started_at)
  select pg_temp.u(p_x), pg_temp.u(p_y), pa.id, pb.id, 'mock', '0.1.0', 'done', 1, '2099-01-01', now()
  from public.agent_personas pa, public.agent_personas pb
  where pa.user_id = pg_temp.u(p_x) and pb.user_id = pg_temp.u(p_y)
  returning id into v_session;
  insert into public.proposals (session_id, user_id, counterpart_id, status, expires_at, opens_at, likes_from,
                                talk_ends_at, ended_notified_at)
  values (v_session, pg_temp.u(p_x), pg_temp.u(p_y), 'pending', p_expires, p_ended - interval '3 days',
          p_ended - interval '1 day', p_ended, p_ended)
  returning id into v_id;
  return v_id;
end;
$$;
create temporary table p (name text primary key, id uuid);
insert into p values
  ('soon',    pg_temp.talk(1, 2, pg_temp.at(12) + interval '20 hours', pg_temp.at(12) - interval '52 hours')),
  ('sooner',  pg_temp.talk(1, 3, pg_temp.at(12) + interval '10 hours', pg_temp.at(12) - interval '62 hours')),
  ('later',   pg_temp.talk(1, 4, pg_temp.at(12) + interval '30 hours', pg_temp.at(12) - interval '42 hours')),
  ('blocked', pg_temp.talk(1, 5, pg_temp.at(12) + interval '20 hours', pg_temp.at(12) - interval '52 hours')),
  ('liked',   pg_temp.talk(1, 6, pg_temp.at(12) + interval '20 hours', pg_temp.at(12) - interval '52 hours')),
  ('muted',   pg_temp.talk(7, 1, pg_temp.at(12) + interval '20 hours', pg_temp.at(12) - interval '52 hours'));
insert into public.blocks (blocker_id, blocked_id) values (pg_temp.u(5), pg_temp.u(1));
update public.profiles set email_notifications = false, push_notifications = false where user_id = pg_temp.u(7);
update public.proposals set status = 'accepted' where id = (select id from p where name = 'liked');
update public.profiles set email_notifications = true, push_notifications = true
where user_id in (select pg_temp.u(n) from generate_series(1, 6) n);

select is((select count(*)::int from public.claim_reminders(200, true, pg_temp.at(3))), 0, '夜中（3時）には取り出さない');
select is((select count(*)::int from public.claim_reminders(200, true, pg_temp.at(21))), 0, '21時からは取り出さない');
create temporary table first_run as select * from public.claim_reminders(200, false, pg_temp.at(12));
select results_eq(
  $$select kind, email, refs, due_at, email_enabled, cardinality(push_tokens) from first_run$$,
  $$select 'expiring'::text, 'remind-1@example.com'::text,
           array[(select id::text from p where name = 'sooner'), (select id::text from p where name = 'soon')],
           pg_temp.at(12) + interval '10 hours', true, 0$$,
  '返事をしていない、期限まで24時間以内の AIマッチングを、1人1行にまとめて取り出す（先の期限・ブロック・いいね済み・通知を止めた人は除く）'
);
select is((select count(*)::int from public.claim_reminders(200, false, pg_temp.at(13))), 0, '同じ AIマッチングは二度取り出さない');
select lives_ok(
  $$select public.release_reminder(recipient_id, kind, refs, notified_at) from first_run$$, '届けられなかった記録を消せる');
select is((select cardinality(refs) from public.claim_reminders(200, false, pg_temp.at(13))), 2, '消した分は、次の回にもう一度取り出す');
update private.reminders set sent_at = sent_at + interval '1 minute';
select lives_ok(
  $$select public.release_reminder(recipient_id, kind, refs, notified_at) from first_run$$, '違う回の記録は消さない（呼んでも失敗しない）');
select is((select count(*)::int from public.claim_reminders(200, false, pg_temp.at(14))), 0, '違う回の記録は残っている');

-- プッシュ通知だけの人
delete from private.reminders;
update public.profiles set push_notifications = true where user_id = pg_temp.u(7);
insert into public.push_tokens (user_id, token, platform) values (pg_temp.u(7), 'ExponentPushToken[remind7]', 'android');
select results_eq(
  $$select email_enabled, push_tokens from public.claim_reminders(200, true, pg_temp.at(12)) where recipient_id = pg_temp.u(7)$$,
  $$values (false, array['ExponentPushToken[remind7]'])$$,
  'メールを止めていても、プッシュ通知の宛先があれば取り出す'
);

-- -----------------------------------------------------------------------------
-- 登録の途中
-- -----------------------------------------------------------------------------
delete from public.proposals where user_id in (pg_temp.u(1), pg_temp.u(7));
update public.profiles
set status = 'onboarding', display_name = null, email_notifications = true, prefecture = '13', consented_at = now(),
    terms_version = '2026-01-01', last_active_at = pg_temp.at(12) - interval '2 days', created_at = pg_temp.at(12) - interval '3 days'
where user_id in (select pg_temp.u(n) from generate_series(11, 19) n);
update public.profiles set questionnaire_completed_at = now() where user_id in (pg_temp.u(12), pg_temp.u(13), pg_temp.u(14));
insert into public.agent_personas (user_id, version, persona_text, hard_constraints, style, is_active, generator_name, generator_version)
select pg_temp.u(n), 1, 'テスト', '{}', '{}', true, 'test', '1' from unnest(array[13, 14]) n;
insert into public.age_verifications (user_id, document_type, storage_path, status)
values (pg_temp.u(14), 'drivers_license', 'x', 'pending');                                              -- 審査待ち
update public.profiles set last_active_at = pg_temp.at(12) - interval '3 hours' where user_id = pg_temp.u(15);  -- さっきまで開いていた
update public.profiles set created_at = pg_temp.at(12) - interval '20 days' where user_id = pg_temp.u(16);      -- 古い
update public.profiles set consented_at = null where user_id = pg_temp.u(17);                                   -- 同意の前
update public.profiles set email_notifications = false where user_id = pg_temp.u(18);                           -- 通知を止めた
update public.profiles set status = 'banned' where user_id = pg_temp.u(19);

select results_eq(
  $$select email, step from public.claim_reminders(200, true, pg_temp.at(12)) where kind = 'signup' order by email$$,
  $$values ('remind-11@example.com'::text, 'questionnaire'::text), ('remind-12@example.com', 'agent'), ('remind-13@example.com', 'age')$$,
  '登録の途中で1日以上止まっている人を、残っている手続きとともに取り出す'
);
select is(
  (select count(*)::int from public.claim_reminders(200, true, pg_temp.at(12) + interval '5 days') where kind = 'signup'),
  1, '登録の途中の知らせは1人に1回だけ（後から当てはまった人だけを取り出す）'
);

-- -----------------------------------------------------------------------------
-- しばらく開いていない人
-- -----------------------------------------------------------------------------
delete from private.reminders;
update public.profiles set email_notifications = false, push_notifications = false;
update public.profiles set email_notifications = true, last_active_at = pg_temp.at(12) - interval '6 days'
where user_id in (select pg_temp.u(n) from generate_series(1, 7) n);
update public.profiles set last_active_at = pg_temp.at(12) - interval '4 days' where user_id = pg_temp.u(2);  -- まだ早い
update public.profiles set last_active_at = pg_temp.at(12) - interval '8 days' where user_id = pg_temp.u(3);  -- もう休み
update public.profiles set status = 'paused' where user_id = pg_temp.u(4);
update public.profiles set auto_matching = false where user_id = pg_temp.u(5);
update public.agent_personas set is_active = false where user_id = pg_temp.u(6);
update public.service_settings set value = '"prelaunch"'::jsonb where key = 'service_phase';
select is((select count(*)::int from public.claim_reminders(200, true, pg_temp.at(12))), 0, '事前登録の間は、開いていない人に知らせない');
update public.service_settings set value = '"beta"'::jsonb where key = 'service_phase';
select results_eq(
  $$select kind, email, due_at from public.claim_reminders(200, true, pg_temp.at(12)) order by email$$,
  $$values ('inactive'::text, 'remind-1@example.com'::text, pg_temp.at(12) + interval '1 day'),
           ('inactive', 'remind-7@example.com', pg_temp.at(12) + interval '1 day')$$,
  'あと2日以内に毎晩のAIマッチングが休みになる人だけを、休みになる時刻とともに取り出す'
);
update public.profiles set last_active_at = pg_temp.at(12) + interval '10 days' where user_id = pg_temp.u(1);
select is(
  (select count(*)::int from public.claim_reminders(200, true, pg_temp.at(12) + interval '16 days') where recipient_id = pg_temp.u(1)),
  0, '30日のうちは、もう一度止まりそうになっても送らない');
update public.profiles set last_active_at = pg_temp.at(12) + interval '25 days' where user_id = pg_temp.u(1);
select is(
  (select count(*)::int from public.claim_reminders(200, true, pg_temp.at(12) + interval '31 days') where recipient_id = pg_temp.u(1)),
  1, '30日たてば、また知らせる');

-- -----------------------------------------------------------------------------
-- 権限
-- -----------------------------------------------------------------------------
set local role authenticated;
select throws_ok($$select * from public.claim_reminders()$$, '42501', null, '利用者は取り出せない');
select throws_ok($$select public.release_reminder(gen_random_uuid(), 'signup', '{}', now())$$, '42501', null, '利用者は記録を消せない');
select throws_ok($$select * from private.reminders$$, '42501', null, '利用者は記録を読めない');
reset role;

select * from finish();
rollback;
