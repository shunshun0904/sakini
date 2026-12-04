-- =============================================================================
-- サキニ：同じメールの受信箱での二重登録を止める（設計判断 185）
--   「taro+1@gmail.com」「t.a.ro@gmail.com」のように、同じ受信箱に届く別名のメールアドレスで、
--   同じ人が新しいアカウントを作るのを止める。
--   ・メールアドレスを、同じ受信箱に届くものどうしで同じになる形（受信箱の鍵）にそろえて、private.user_email_keys に残す
--     （小文字にし、「+」から後ろを外す。Gmail は「.」も外し、googlemail.com を gmail.com にする）。
--     登録とメールアドレスの変更のたびに、auth.users のトリガーが書き直す。退会（auth.users の論理削除で
--     メールアドレスが置き換わる）と削除で消える
--   ・ログインした本人が呼ぶ public.my_duplicate_account() が、同じ受信箱で先にログインした別のアカウントがあるかを返す。
--     あれば、本人の画面に「すでに登録されています」と出し、同意から先へ進ませない（前のアカウントが利用停止なら
--     「ご利用いただけません」）。前のアカウントのメールアドレスや ID は返さない
--   ・先か後かは、メールアドレスを確かめた時刻（auth.users.email_confirmed_at。コードかリンクで初めてログインした時刻）で
--     決める。確かめていないアカウント（他人がメールアドレスを入れただけで、コードを受け取れていない）は数えない
--     （他人に登録を邪魔させない）
--   ・退会した人（profiles.status = 'deleted'）は数えない（退会したあとは、別名でも登録し直せる）
--   ・審査用・架空の利用者・オーナーのテスト用（review_accounts）と運営者は、どちらの側でも数えない
--     （オーナーは別名のメールアドレスでテスト用アカウントを作るため。設計判断 141）
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 受信箱の鍵：同じ受信箱に届くメールアドレスどうしで同じ値になる形（そろえられない形なら null）
-- -----------------------------------------------------------------------------
create or replace function private.email_inbox_key(p_email text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_at integer;
  v_local text;
  v_domain text;
begin
  if strpos(v_email, '@') = 0 then
    return null;
  end if;
  -- 最後の @ で分ける（@ より前に @ を含むメールアドレスもありうるため）
  v_at := length(v_email) - strpos(reverse(v_email), '@') + 1;
  v_local := left(v_email, v_at - 1);
  v_domain := substr(v_email, v_at + 1);
  -- Gmail は「.」を区別しない。googlemail.com は gmail.com と同じ受信箱
  if v_domain in ('gmail.com', 'googlemail.com') then
    v_domain := 'gmail.com';
    v_local := replace(v_local, '.', '');
  end if;
  -- 「+」から後ろは同じ受信箱に届く（Gmail・Outlook・iCloud など）。先頭の「+」は外さない
  if strpos(v_local, '+') > 1 then
    v_local := left(v_local, strpos(v_local, '+') - 1);
  end if;
  if v_local = '' or v_domain = '' then
    return null;
  end if;
  return v_local || '@' || v_domain;
end;
$$;
comment on function private.email_inbox_key(text) is
  'メールアドレスを、同じ受信箱に届くものどうしで同じになる形にそろえる（小文字・「+」から後ろを外す・Gmail は「.」も外す。設計判断 185）';

-- -----------------------------------------------------------------------------
-- 受信箱の鍵の記録（サーバーの関数だけが読み書きする）
-- -----------------------------------------------------------------------------
create table private.user_email_keys (
  user_id uuid primary key references auth.users (id) on delete cascade,
  inbox_key text not null
);
comment on table private.user_email_keys is
  '利用者のメールアドレスの受信箱の鍵（同じ受信箱の別名での二重登録を見つけるため。設計判断 185）。auth.users のトリガーが書き直す';
create index user_email_keys_inbox_key_idx on private.user_email_keys (inbox_key);

-- 書き直す（そろえられないメールアドレスなら消す）。失敗しても、登録・ログイン・メールアドレスの変更は止めない
create or replace function private.sync_user_email_key(p_user_id uuid, p_email text)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_key text := private.email_inbox_key(p_email);
begin
  if v_key is null then
    delete from private.user_email_keys where user_id = p_user_id;
  else
    insert into private.user_email_keys (user_id, inbox_key)
    values (p_user_id, v_key)
    on conflict (user_id) do update set inbox_key = excluded.inbox_key;
  end if;
exception when others then
  -- 記録できなければ、この人の二重登録だけ見つけられない（登録を止めるよりよい）。メールアドレスはログに残さない
  raise warning 'sync_user_email_key failed: %', sqlstate;
end;
$$;
revoke all on function private.sync_user_email_key(uuid, text) from public;

-- 登録時（前の版は 20261123132000_functions.sql）：profiles を作り、受信箱の鍵を記録する
create or replace function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (user_id) values (new.id)
  on conflict (user_id) do nothing;
  perform private.sync_user_email_key(new.id, new.email);
  return new;
end;
$$;

-- メールアドレスが変わったとき（メールアドレスの変更・退会の論理削除）
create or replace function private.handle_user_email_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.sync_user_email_key(new.id, new.email);
  return new;
end;
$$;
revoke all on function private.handle_user_email_change() from public;

create trigger on_auth_user_email_changed
  after update of email on auth.users
  for each row
  when (old.email is distinct from new.email)
  execute function private.handle_user_email_change();

-- いまの利用者の分を記録する（退会済みの人は、メールアドレスが置き換わっているので入らない）
insert into private.user_email_keys (user_id, inbox_key)
select u.id, private.email_inbox_key(u.email::text)
from auth.users u
where u.deleted_at is null
  and private.email_inbox_key(u.email::text) is not null
on conflict (user_id) do nothing;

-- -----------------------------------------------------------------------------
-- ログインした本人の、同じ受信箱の前のアカウント（設計判断 185）
--   'registered'：同じ受信箱で先にログインした、利用できるアカウントがある（「すでに登録されています」）
--   'unavailable'：同じ受信箱の前のアカウントが、すべて利用停止（「ご利用いただけません」）
--   null：ない（本人が審査用・テスト用・運営者のときも null）
-- 前のアカウントのメールアドレスや ID は返さない
-- -----------------------------------------------------------------------------
create or replace function public.my_duplicate_account()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  with me as (
    select u.id, k.inbox_key, coalesce(u.email_confirmed_at, 'infinity'::timestamptz) as confirmed_at
    from auth.users u
    join private.user_email_keys k on k.user_id = u.id
    where u.id = (select auth.uid())
      and coalesce(u.raw_app_meta_data ->> 'role', '') <> 'operator'
      and not exists (select 1 from public.review_accounts ra where ra.user_id = u.id)
  ),
  earlier as (
    select p.status
    from me
    join private.user_email_keys k on k.inbox_key = me.inbox_key and k.user_id <> me.id
    join auth.users o on o.id = k.user_id
    join public.profiles p on p.user_id = o.id
    where o.deleted_at is null
      and o.email_confirmed_at is not null
      and (o.email_confirmed_at, o.id) < (me.confirmed_at, me.id)
      and p.status <> 'deleted'
      and coalesce(o.raw_app_meta_data ->> 'role', '') <> 'operator'
      and not exists (select 1 from public.review_accounts ra where ra.user_id = o.id)
  )
  select case
    when exists (select 1 from earlier where status <> 'banned') then 'registered'
    when exists (select 1 from earlier) then 'unavailable'
  end;
$$;
comment on function public.my_duplicate_account() is
  '同じメールの受信箱で先にログインした別のアカウントがあれば registered（利用停止だけなら unavailable）。本人の分だけ。設計判断 185';
revoke all on function public.my_duplicate_account() from public, anon;
grant execute on function public.my_duplicate_account() to authenticated, service_role;
