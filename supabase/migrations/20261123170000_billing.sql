-- 料金体系：女性は無料（顔写真が必須）、女性以外はマッチング後のメッセージが有料（月額の有料会員）
--   * subscriptions：有料会員の状態。Stripe の Webhook を受けたサーバーだけが書き、本人は読むだけ
--   * can_message()：メッセージを読む・送る権利（女性、または有料会員）
--   * messages の RLS：権利がない人は、お相手のメッセージを読めず、送れない（自分のメッセージは読める）
--   * list_my_matches：権利がない人には、お相手のメッセージの本文を返さない（届いたことと未読の数は返す）
--   * messaging_access()：画面に出す、自分の権利と有料会員の状態
--   * list_matching_candidates：女性は、承認済みの写真が1枚以上あるときだけお相手探しの対象にする
--   * profiles：年齢確認の承認後は、本人は性別を変えられない（女性は無料のため）

-- -----------------------------------------------------------------------------
-- 有料会員
-- -----------------------------------------------------------------------------
create table public.subscriptions (
  user_id uuid primary key references public.profiles (user_id) on delete cascade,
  provider text not null default 'stripe',
  customer_id text,                       -- 決済サービスの顧客ID
  subscription_id text unique,            -- 決済サービスの定期購読ID
  status text not null,                   -- 定期購読の状態（active, trialing, past_due, canceled など）
  current_period_end timestamptz,         -- 今の期間の終わり（次の更新日）
  cancel_at_period_end boolean not null default false, -- 期間の終わりで解約する予約
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table public.subscriptions is '有料会員の状態（決済サービスの Webhook でサーバーが書く）';

create trigger subscriptions_set_updated_at
  before update on public.subscriptions
  for each row execute function public.set_updated_at();

alter table public.subscriptions enable row level security;
revoke all on public.subscriptions from anon, authenticated;
grant select on public.subscriptions to authenticated;
grant all on public.subscriptions to service_role;

create policy subscriptions_select_own
  on public.subscriptions for select to authenticated
  using (user_id = (select auth.uid()));
comment on policy subscriptions_select_own on public.subscriptions is '本人だけが自分の有料会員の状態を読める';

-- -----------------------------------------------------------------------------
-- メッセージを読む・送る権利：女性、または有料会員（支払いの再試行中も含む）
-- -----------------------------------------------------------------------------
create or replace function public.can_message()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select p.gender = 'female' from public.profiles p where p.user_id = (select auth.uid())),
    false
  )
  or exists (
    select 1 from public.subscriptions s
    where s.user_id = (select auth.uid())
      and s.status in ('active', 'trialing', 'past_due')
  );
$$;
revoke all on function public.can_message() from public, anon;
grant execute on function public.can_message() to authenticated;

create or replace function public.messaging_access()
returns table (
  allowed boolean,
  reason text,                 -- female（女性は無料）/ subscribed（有料会員）/ none
  subscription_status text,
  current_period_end timestamptz,
  cancel_at_period_end boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  select public.can_message(),
         case
           when p.gender = 'female' then 'female'
           when s.status in ('active', 'trialing', 'past_due') then 'subscribed'
           else 'none'
         end,
         s.status,
         s.current_period_end,
         coalesce(s.cancel_at_period_end, false)
  from public.profiles p
  left join public.subscriptions s on s.user_id = p.user_id
  where p.user_id = (select auth.uid());
$$;
revoke all on function public.messaging_access() from public, anon;
grant execute on function public.messaging_access() to authenticated;

-- -----------------------------------------------------------------------------
-- messages の RLS：権利がない人は、お相手のメッセージを読めず、送れない
-- -----------------------------------------------------------------------------
drop policy messages_select_participant on public.messages;
create policy messages_select_participant
  on public.messages for select to authenticated
  using (
    exists (
      select 1 from public.matches m
      where m.id = messages.match_id
        and (select auth.uid()) in (m.user_a, m.user_b)
    )
    and (sender_id = (select auth.uid()) or (select public.can_message()))
  );
comment on policy messages_select_participant on public.messages is
  'マッチの当事者が読める。お相手のメッセージは、女性か有料会員だけが読める';

drop policy messages_insert_participant_active on public.messages;
create policy messages_insert_participant_active
  on public.messages for insert to authenticated
  with check (
    sender_id = (select auth.uid())
    and exists (
      select 1 from public.matches m
      where m.id = messages.match_id
        and m.status = 'active'
        and (select auth.uid()) in (m.user_a, m.user_b)
    )
    and (select public.can_message())
  );
comment on policy messages_insert_participant_active on public.messages is
  '成立中のマッチの当事者が自分名義で送る。女性か有料会員に限る';

-- -----------------------------------------------------------------------------
-- 自分のマッチの一覧：権利がない人には、お相手のメッセージの本文を返さない
-- -----------------------------------------------------------------------------
create or replace function public.list_my_matches()
returns table (
  match_id uuid,
  counterpart_id uuid,
  counterpart_name text,
  status public.match_status,
  created_at timestamptz,
  last_message text,
  last_message_at timestamptz,
  unread_count integer
)
language sql
stable
security definer
set search_path = ''
as $$
  select m.id,
         case when m.user_a = (select auth.uid()) then m.user_b else m.user_a end,
         cp.display_name,
         m.status,
         m.created_at,
         -- メッセージの権利がない人には、お相手のメッセージの本文を返さない（届いたことと件数は分かる）
         case when lm.sender_id = (select auth.uid()) or (select public.can_message()) then lm.body end,
         lm.created_at,
         (select count(*)::int from public.messages x
          where x.match_id = m.id
            and x.sender_id <> (select auth.uid())
            and x.created_at > coalesce(
              case when m.user_a = (select auth.uid()) then m.a_last_read_at else m.b_last_read_at end,
              '-infinity'::timestamptz))
  from public.matches m
  join public.profiles cp
    on cp.user_id = case when m.user_a = (select auth.uid()) then m.user_b else m.user_a end
  left join lateral (
    select body, created_at, sender_id from public.messages x
    where x.match_id = m.id order by x.created_at desc limit 1
  ) lm on true
  where (select auth.uid()) in (m.user_a, m.user_b)
    and not exists (
      select 1 from public.blocks b
      where b.blocker_id = (select auth.uid())
        and b.blocked_id = case when m.user_a = (select auth.uid()) then m.user_b else m.user_a end
    )
  order by coalesce(lm.created_at, m.created_at) desc;
$$;

-- -----------------------------------------------------------------------------
-- 日次バッチの対象者：女性は、承認済みの写真が1枚以上あるときだけ
-- -----------------------------------------------------------------------------
create or replace function public.list_matching_candidates()
returns table (
  user_id uuid,
  display_name text,
  gender public.gender,
  seeking_gender public.gender,
  birth_date date,
  prefecture text,
  plan text,
  persona_id uuid,
  persona_text text,
  hard_constraints jsonb,
  style jsonb
)
language sql
stable
security definer
set search_path = ''
as $$
  with areas as (
    select jsonb_array_elements_text(value) as code
    from public.service_settings where key = 'service_area_prefectures'
  ),
  threshold as (
    select coalesce((select (value #>> '{}')::int from public.service_settings
                     where key = 'report_suspend_threshold'), 3) as n
  ),
  reported as (
    select reported_id, count(*) as open_reports
    from public.reports where status = 'open' group by reported_id
  )
  select p.user_id, p.display_name, p.gender, p.seeking_gender, p.birth_date, p.prefecture, p.plan,
         ap.id, ap.persona_text, ap.hard_constraints, ap.style
  from public.profiles p
  join public.agent_personas ap on ap.user_id = p.user_id and ap.is_active
  left join reported r on r.reported_id = p.user_id
  where p.status = 'active'
    and p.age_verified_at is not null
    and p.prefecture in (select code from areas)
    and p.gender is not null
    and p.seeking_gender is not null
    and p.birth_date is not null
    -- 女性は、顔写真が運営に承認されるまでお相手探しの対象にしない
    and (
      p.gender <> 'female'
      or exists (
        select 1 from public.photos ph
        where ph.user_id = p.user_id and ph.review_status = 'approved'
      )
    )
    and coalesce(r.open_reports, 0) < (select n from threshold);
$$;

-- -----------------------------------------------------------------------------
-- 年齢確認の承認後は、本人は性別を変えられない（運営は service role で直せる）
-- -----------------------------------------------------------------------------
create or replace function private.lock_verified_gender()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.gender is distinct from old.gender
     and old.age_verified_at is not null
     and current_user not in ('service_role', 'postgres', 'supabase_admin') then
    raise exception 'gender cannot be changed after age verification' using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger profiles_lock_verified_gender
  before update of gender on public.profiles
  for each row execute function private.lock_verified_gender();
