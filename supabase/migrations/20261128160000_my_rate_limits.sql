-- =============================================================================
-- ログインした人の回数制限を、本人のトークンで数える（設計判断 152。docs/service-role-usage.md の「減らす計画」の 4.）
--
-- これまでは、画面のサーバーが呼ばれるたびに secret キーで consume_rate_limit を呼んでいた（28 のルート）。
-- これからは、本人のトークンで consume_my_rate_limit を呼ぶ。数える名前は DB が auth.uid() から作り、上限と窓は
-- DB の決まり（private.rate_limit_rules）から読む。本人が Supabase の API から直接呼んでも、自分の回数が増えるだけで、
-- ほかの人の回数にも、上限にも触れない。決まりにない名前は数えないので、行を際限なく増やすこともできない。
-- 数える名前（「名前:利用者の ID」）はこれまでと同じなので、切り替えても、それまでの回数を引き継ぐ。
-- ログインしていない人の回数制限（お問い合わせ。IP で数える）は、これまでどおりサーバーが secret キーで数える
--
-- あなたのAIのすぐの作り直し（初めて作るときも含む）とサンプル会話は、どちらも Claude を呼ぶので、24時間に3回までにする
-- （オーナーの判断 2026-11-29。設計判断 153）。作り直しが上限を超えても、直した質問票は毎晩の処理であなたのAIに反映する。
-- 初めて作るときは、作れたときだけ1日3回の分に数える（Claude が止まって失敗が続いても、登録が1日止まらないように。
-- 試す回数は agentCreate で、これまでと同じ1時間に10回まで）
-- 上限に当たった人は private.rate_limit_denials に1日1行だけ残し、運営の画面で数を見る（有料で回数を足すかを決める材料）
-- =============================================================================

create table private.rate_limit_rules (
  name text primary key check (name ~ '^[a-zA-Z]{1,40}$'),
  max_count integer not null check (max_count between 1 and 10000),
  window_seconds integer not null check (window_seconds between 1 and 604800),
  description text not null
);
comment on table private.rate_limit_rules is
  'ログインした人の回数制限の決まり（窓 window_seconds 秒の中で max_count 回まで）。画面のサーバーは名前だけを渡す（apps/web/src/lib/rate-limit.ts。設計判断 152）';

insert into private.rate_limit_rules (name, max_count, window_seconds, description) values
  ('ageVerification', 5, 3600, '年齢確認の書類の提出'),
  ('agentCreate', 10, 3600, 'あなたのAIを初めて作るのを試す回数（失敗も数える。作れた分は agentGenerate にも数える。設計判断 153）'),
  ('agentGenerate', 3, 86400, 'あなたのAIを作る・作り直す（初めて作るときも含めて24時間に3回まで。超えた分は、直した質問票を毎晩の処理で反映する。設計判断 153）'),
  ('agentPreview', 3, 86400, 'あなたのAIのサンプル会話（24時間に3回まで。設計判断 153）'),
  ('questionnaire', 120, 3600, '質問票の回答の保存'),
  ('matchingCount', 60, 3600, '質問票の途中で出す、条件に合う人数（段の切り替えのたび。設計判断 136）'),
  ('report', 10, 3600, '通報'),
  ('aiReport', 10, 3600, 'AI が作った内容の報告'),
  ('feedback', 20, 3600, 'β版の声（ホームのご意見と、本マッチングのあとの一言。設計判断 94）'),
  ('block', 30, 3600, 'ブロック'),
  ('endMatch', 30, 3600, '本マッチングを終える'),
  ('proposalRespond', 60, 3600, '提案への返事'),
  ('consent', 20, 3600, '規約への同意（設計判断 67。ふつうの使い方では届かない回数）'),
  ('area', 20, 3600, 'お住まいの地域（設計判断 67）'),
  ('settings', 120, 3600, '設定の変更（位置情報の距離の条件と、使うのをやめる操作を含む。設計判断 67）'),
  ('discover', 300, 3600, 'さがすの一覧（絞り込み・ページ送り・選んだお相手の一覧を含む。設計判断 122）'),
  ('pick', 30, 3600, 'さがすでお相手を選ぶ（1日に選べる人数は別に数える。ここでは押し続けるのを止める）'),
  ('discoverBonus', 120, 3600, 'ログインボーナス（ホームとさがすを開くたびに呼ぶ。付くのは1日1回。設計判断 123）'),
  ('location', 30, 86400, '位置情報の更新（画面を開いたときに12時間ごと。手で更新する分も見て、1日30回まで。設計判断 118）'),
  ('accountDelete', 5, 3600, '退会'),
  ('withdrawalChoice', 10, 3600, '退会の手前の画面で選ばれたもの（設計判断 125。ふつうは1時間に数回まで）'),
  ('deviceReport', 60, 3600, 'アプリの起動ごとに送る端末の識別子（設計判断 100）'),
  ('pushToken', 60, 3600, 'アプリのプッシュ通知の宛先の登録・削除（起動とログアウトのたび。設計判断 102）'),
  ('billingCheckout', 10, 3600, '有料会員の申し込みの画面を作る（Stripe の API を呼ぶ）'),
  ('googlePlayPurchase', 30, 3600, 'Google Play の課金（購入に付ける ID と、購入の確かめ。設計判断 106）'),
  ('billingPortal', 20, 3600, 'Stripe の管理の画面を作る');

-- 上限に当たった人（名前・利用者・日本時間の日ごとに1行。退会すると消える）
create table private.rate_limit_denials (
  name text not null,
  user_id uuid not null references auth.users (id) on delete cascade,
  denied_on date not null,
  primary key (name, user_id, denied_on)
);
comment on table private.rate_limit_denials is
  '回数制限の上限に当たった人。名前・利用者・日本時間の日ごとに1行。180日より前の行は、次に上限に当たった人がいたときに消す（設計判断 153）';

create or replace function public.consume_my_rate_limit(p_name text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_rule private.rate_limit_rules%rowtype;
  v_allowed boolean;
  v_today date := (now() at time zone 'Asia/Tokyo')::date;
begin
  if v_user is null then
    raise exception 'login required' using errcode = '42501';
  end if;

  select * into v_rule from private.rate_limit_rules r where r.name = p_name;
  if not found then
    raise exception 'unknown rate limit: %', p_name using errcode = '22023';
  end if;

  v_allowed := public.consume_rate_limit(p_name || ':' || v_user::text, v_rule.max_count, v_rule.window_seconds);
  if not v_allowed then
    -- 退会した直後で、まだ期限の切れていないトークンなら、利用者の行がないので残さない
    insert into private.rate_limit_denials (name, user_id, denied_on)
    select p_name, v_user, v_today
    where exists (select 1 from auth.users u where u.id = v_user)
    on conflict do nothing;
    delete from private.rate_limit_denials where denied_on < v_today - 180;
  end if;
  return v_allowed;
end;
$$;
comment on function public.consume_my_rate_limit(text) is
  'ログインした本人の回数を1つ数え、決まり（private.rate_limit_rules）の上限の中なら true を返す。数える名前は auth.uid() から作る（設計判断 152）';
revoke all on function public.consume_my_rate_limit(text) from public, anon, authenticated;
grant execute on function public.consume_my_rate_limit(text) to authenticated;

-- 運営の画面：直近 p_days 日（日本時間）に上限に当たった人の数（名前ごと。設計判断 153）
create or replace function public.admin_rate_limit_denials(p_days integer default 30)
returns table (name text, users integer, user_days integer)
language sql
stable
security definer
set search_path = ''
as $$
  select d.name, count(distinct d.user_id)::integer, count(*)::integer
  from private.rate_limit_denials d
  where d.denied_on > (now() at time zone 'Asia/Tokyo')::date - least(greatest(coalesce(p_days, 30), 1), 180)
  group by d.name
  order by d.name;
$$;
comment on function public.admin_rate_limit_denials(integer) is
  '直近の日に回数制限の上限に当たった人の数と、のべ日数（運営の画面。設計判断 153）';
revoke all on function public.admin_rate_limit_denials(integer) from public, anon, authenticated;
grant execute on function public.admin_rate_limit_denials(integer) to service_role;
