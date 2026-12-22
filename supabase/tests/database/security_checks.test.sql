-- 自分でできる診断（設計判断 87）：権限の決まりが崩れていないかを、まとめて確かめる。
-- 新しいテーブル・関数・バケットを足したときに、ここが落ちたら、意図したものかを確かめてから直す
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

select is(
  (select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname in ('public', 'private') and p.prosecdef
     and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%')),
  0,
  'security definer の関数は、すべて search_path を決めている（別のスキーマの同名の物にすり替えられない）'
);

select results_eq(
  $$select p.proname::text collate "default" from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and has_function_privilege('anon', p.oid, 'execute')
    order by 1$$,
  $$values ('app_requirements'), ('current_site_notice'), ('get_service_area_prefectures'),
           ('hidden_message_body'), ('is_operator'), ('referral_code_is_valid'), ('service_phase')$$,
  'ログインしていない人が呼べる関数は、公開してよいものだけ（アプリの最低バージョン、お知らせ、提供エリア、段階、招待コードの確かめなど）'
);

-- 本番の Advisors は、security definer の関数を呼べる人を警告する（ログインしていない人は 0028、ログインした人は 0029）。
-- 手元の Advisors には出ないため、ここで一覧にして見張る（ログインしていない人の分は上のテスト。設計判断 119）。
-- 一覧に足すときは、公開してよい値か、本人（auth.uid()）・マッチや提案の当事者の分だけを返す・変えることを確かめてから足す
select results_eq(
  $$select p.proname::text collate "default" from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prosecdef and has_function_privilege('authenticated', p.oid, 'execute')
    order by 1$$,
  $$values ('add_acquaintance_key'), ('add_voice_request'), ('age_verification_retry'), ('ai_chat_enabled'), ('ai_chat_status'),
           ('app_requirements'), ('begin_ai_chat_turn'),
           ('block_user'), ('can_message'), ('cancel_my_ai_chat_turn'),
           ('claim_discover_bonus'), ('claim_referral'), ('consume_my_rate_limit'), ('create_pick'), ('current_site_notice'),
           ('delete_acquaintance_key'), ('discover_shows'), ('discover_status'),
           ('end_match'), ('get_match_detail'), ('get_proposal_counterpart'),
           ('get_service_area_prefectures'), ('has_recent_login'), ('hide_discover_user'), ('issue_selfie_pose'),
           ('list_my_acquaintance_keys'), ('list_my_blocks'),
           ('list_my_discover_hides'), ('list_my_matches'),
           ('list_my_picks'), ('list_my_proposals'), ('mark_match_read'), ('messaging_access'),
           ('my_ai_chat_talker_count'), ('my_candidates_exhausted'), ('my_conversation_count'),
           ('my_duplicate_account'), ('my_referral_code'),
           ('referral_code_is_valid'), ('search_discover'), ('service_phase'),
           ('set_ai_chat_enjoyed'), ('sign_out_all_devices'),
           ('touch_activity'), ('unblock_user'), ('unhide_discover_user'), ('unread_message_count')$$,
  'ログインした人が呼べる security definer の関数は、この一覧だけ（公開してよい値か、本人・当事者の分だけを返す・変える）'
);

select is(
  (select count(*)::int from information_schema.role_table_grants
   where grantee = 'anon' and table_schema = 'public'),
  0,
  'ログインしていない人は、public のテーブルを直接読めず書けない'
);

select is(
  (select array_agg(column_name::text collate "default" order by column_name::text collate "default")
   from information_schema.column_privileges
   where grantee = 'authenticated' and table_schema = 'public' and table_name = 'profiles'
     and privilege_type = 'UPDATE'),
  array['ai_chat_open', 'auto_matching', 'discoverable', 'display_name', 'email_notifications', 'gender',
        'push_notifications', 'research_participation', 'seeking_gender'],
  '利用者が自分で書き換えられるプロフィールの列は、この9つだけ（通知の設定と、さがすに出るか（設計判断 122）、研究・分析への協力（設計判断 147）、提案のお相手が自分の AI と話せるか（設計判断 190）、毎晩の自動のAIマッチングを受けるか（設計判断 197）を含む。状態・年齢確認・本人確認のやり直し・研究・分析への協力を切り替えた日時などはサーバーだけ）'
);

select is(
  (select count(*)::int from pg_tables where schemaname = 'public' and not rowsecurity),
  0,
  'public のテーブルは、すべて RLS が有効'
);

select is(
  (select count(*)::int from pg_policies
   where schemaname in ('public', 'storage')
     and (coalesce(qual, '') like '%is_operator%' or coalesce(with_check, '') like '%is_operator%')),
  0,
  '運営者の印（is_operator）で読み書きできる RLS のポリシーはない（運営の読み書きは管理画面のサーバーだけ。トークンが盗まれても、WAF と操作の記録を通らずに読み書きできない。設計判断 152）'
);

select ok(
  not has_any_column_privilege('authenticated', 'public.service_settings', 'SELECT, INSERT, UPDATE, REFERENCES')
    and not has_table_privilege('authenticated', 'public.service_settings', 'DELETE, TRUNCATE'),
  'ログインした人には、service_settings の権限がない（列ごとの権限も。公開してよい値は関数が返す）'
);

select is(
  (select count(*)::int from storage.buckets where public),
  0,
  'ストレージのバケットは、すべて非公開（書類・自撮り・写真は署名付きURLか RLS でだけ見られる）'
);

select is(
  (select count(*)::int from storage.buckets
   where file_size_limit is null or file_size_limit > 10485760 or allowed_mime_types is null),
  0,
  'バケットには、大きさの上限（10MB）と、受け付ける画像の種類を決めている'
);

select * from finish();
rollback;
