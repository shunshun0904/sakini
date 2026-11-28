-- =============================================================================
-- ログインした人の回数制限を、本人のトークンで数える（設計判断 152。docs/service-role-usage.md の「減らす計画」の 4.）
--
-- これまでは、画面のサーバーが呼ばれるたびに secret キーで consume_rate_limit を呼んでいた（28 のルート）。
-- これからは、本人のトークンで consume_my_rate_limit を呼ぶ。数える名前は DB が auth.uid() から作り、上限と窓は
-- DB の決まり（private.rate_limit_rules）から読む。本人が Supabase の API から直接呼んでも、自分の回数が増えるだけで、
-- ほかの人の回数にも、上限にも触れない。決まりにない名前は数えないので、行を際限なく増やすこともできない。
-- 数える名前（「名前:利用者の ID」）はこれまでと同じなので、切り替えても、それまでの回数を引き継ぐ。
-- ログインしていない人の回数制限（お問い合わせ。IP で数える）は、これまでどおりサーバーが secret キーで数える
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
  ('agentGenerate', 10, 3600, 'あなたのAIを作る・作り直す'),
  ('agentPreview', 20, 3600, 'あなたのAIの話し方の試し'),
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

create or replace function public.consume_my_rate_limit(p_name text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_rule private.rate_limit_rules%rowtype;
begin
  if v_user is null then
    raise exception 'login required' using errcode = '42501';
  end if;

  select * into v_rule from private.rate_limit_rules r where r.name = p_name;
  if not found then
    raise exception 'unknown rate limit: %', p_name using errcode = '22023';
  end if;

  return public.consume_rate_limit(p_name || ':' || v_user::text, v_rule.max_count, v_rule.window_seconds);
end;
$$;
comment on function public.consume_my_rate_limit(text) is
  'ログインした本人の回数を1つ数え、決まり（private.rate_limit_rules）の上限の中なら true を返す。数える名前は auth.uid() から作る（設計判断 152）';
revoke all on function public.consume_my_rate_limit(text) from public, anon, authenticated;
grant execute on function public.consume_my_rate_limit(text) to authenticated;
