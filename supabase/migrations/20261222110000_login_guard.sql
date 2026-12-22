-- =============================================================================
-- ログインを乗っ取られたときに、居座れないようにする（設計判断 238）
--   1. 審査用アカウントのほかは、パスワードを持てない（メールのコードと外部のログインだけ）
--   2. メールアドレスの変更は、15分以内のログインがある人だけ
--   3. 本人が、すべての端末からログアウトできる
-- Supabase の Auth は公開の API から直接呼べるので、画面だけでなく DB で断る
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. パスワード
--   登録のとき（insert）は、値を捨てて登録を続ける。Auth は、メールのコードでの登録でもランダムなパスワードを付ける。
--   また、他人のメールアドレスとパスワードで先に登録しておき、本人がログインした後に入る手口も、これで使えない。
--   後から付ける・変えるとき（update）は、断る
-- -----------------------------------------------------------------------------
create function private.guard_user_password()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(new.encrypted_password, '') = '' then
    return new;
  end if;
  if tg_op = 'INSERT' then
    new.encrypted_password := '';
    return new;
  end if;
  if new.encrypted_password is not distinct from old.encrypted_password
     or exists (select 1 from public.review_accounts r
                where r.user_id = new.id and r.role = 'reviewer') then
    return new;
  end if;
  raise exception 'password_not_allowed' using errcode = '42501';
end;
$$;
revoke all on function private.guard_user_password() from public;
comment on function private.guard_user_password() is
  '審査用アカウントのほかは、パスワードを持てないようにする（設計判断 238）';

create trigger guard_user_password
  before insert or update of encrypted_password on auth.users
  for each row execute function private.guard_user_password();

-- いまの利用者に付いているパスワード（Auth が付けたランダムな値を含む）も消す
update auth.users u
set encrypted_password = ''
where coalesce(u.encrypted_password, '') <> ''
  and not exists (select 1 from public.review_accounts r
                  where r.user_id = u.id and r.role = 'reviewer');

-- -----------------------------------------------------------------------------
-- 2. メールアドレスの変更
--   ログインしたままの端末を他人に使われても、メールアドレスを変えられないようにする。
--   ログインし直すには、いまのメールアドレスか、外部のログインが要る。
--   メールアドレスのまだない人の登録（設計判断 211）と、運営がスクリプトで変えるとき（email を直に変える）は除く
-- -----------------------------------------------------------------------------
create function private.has_recent_login(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from auth.sessions s
                 where s.user_id = p_user_id and s.created_at > now() - interval '15 minutes');
$$;
revoke all on function private.has_recent_login(uuid) from public;
comment on function private.has_recent_login(uuid) is
  '15分以内にログインしたか（続けて使っているだけのセッションは数えない。設計判断 238）';

create function private.guard_user_email_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(old.email, '') <> '' and not private.has_recent_login(new.id) then
    raise exception 'recent_login_required' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function private.guard_user_email_change() from public;
comment on function private.guard_user_email_change() is
  'メールアドレスの変更の申し込みを、15分以内のログインがある人だけにする（設計判断 238）';

create trigger guard_user_email_change
  before update of email_change, email_change_token_new on auth.users
  for each row
  when (coalesce(new.email_change, '') <> ''
        and (new.email_change is distinct from old.email_change
             or new.email_change_token_new is distinct from old.email_change_token_new))
  execute function private.guard_user_email_change();

-- 画面が、変更の前にログインし直してもらうかを決める
create function public.has_recent_login()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.has_recent_login((select auth.uid()));
$$;
revoke all on function public.has_recent_login() from public, anon;
grant execute on function public.has_recent_login() to authenticated;
comment on function public.has_recent_login() is
  '本人が15分以内にログインしたか（メールアドレスの変更の前に画面が見る。設計判断 238）';

-- -----------------------------------------------------------------------------
-- 3. すべての端末からログアウトする（プッシュ通知の宛先も、すべて消す）
-- -----------------------------------------------------------------------------
create function public.sign_out_all_devices()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
begin
  if v_user_id is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  delete from public.push_tokens where user_id = v_user_id;
  delete from auth.sessions where user_id = v_user_id;
end;
$$;
revoke all on function public.sign_out_all_devices() from public, anon;
grant execute on function public.sign_out_all_devices() to authenticated;
comment on function public.sign_out_all_devices() is
  '本人のログインを、すべての端末で切り、プッシュ通知の宛先も消す（設計判断 238）';
