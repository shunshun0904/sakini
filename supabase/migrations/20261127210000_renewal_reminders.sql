-- 3・6・12か月のプランの更新の前のお知らせ（Notion #97。オーナーの判断 2026-11-27。設計判断 133）
--   更新日の7日前から、3・6・12か月のプランの有料会員に1回だけメールで知らせる（ワーカーが毎日送る）。
--   同じ更新日に二度送らないよう、送った更新日を subscriptions.renewal_reminded_for に残す。
--   解約の予約済み・支払いの再試行中・退会・利用停止の人には送らない。請求の知らせなので、
--   メールの通知をオフにしている人にも送る

alter table public.subscriptions add column renewal_reminded_for timestamptz;
comment on column public.subscriptions.renewal_reminded_for is
  '更新の前のお知らせを送った更新日（current_period_end）。同じ更新日に二度送らない（設計判断 133）';

-- -----------------------------------------------------------------------------
-- 送る相手を取り出し、送った更新日を記録する（同時に動いても二重に取り出さない）
--   p_within_days：更新日まで何日以内の人に送るか（1〜30）
-- -----------------------------------------------------------------------------
create or replace function public.claim_renewal_reminders(
  p_within_days integer default 7,
  p_limit integer default 200
)
returns table (
  user_id uuid,
  email text,
  plan_months smallint,
  current_period_end timestamptz,
  provider text
)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if p_within_days is null or p_within_days < 1 or p_within_days > 30 then
    raise exception 'p_within_days must be between 1 and 30' using errcode = '22023';
  end if;

  return query
  with due as (
    select s.user_id
    from public.subscriptions s
    join public.profiles p on p.user_id = s.user_id
    join auth.users u on u.id = s.user_id
    where s.plan_months in (3, 6, 12)
      and s.status = 'active'
      and not s.cancel_at_period_end
      and s.current_period_end > now()
      and s.current_period_end <= now() + make_interval(days => p_within_days)
      and s.renewal_reminded_for is distinct from s.current_period_end
      and p.status in ('active', 'paused')
      and coalesce(u.email, '') <> ''
    order by s.current_period_end
    limit greatest(coalesce(p_limit, 0), 0)
    for update of s skip locked
  )
  update public.subscriptions s
  set renewal_reminded_for = s.current_period_end
  from due
  where s.user_id = due.user_id
  returning
    s.user_id,
    (select u.email::text from auth.users u where u.id = s.user_id),
    s.plan_months,
    s.current_period_end,
    s.provider;
end;
$$;
comment on function public.claim_renewal_reminders(integer, integer) is
  '更新の前のお知らせを送る相手を取り出し、送った更新日を記録する（ワーカーだけ。設計判断 133）';

-- 送れなかったときは記録を戻す（次の回にもう一度送る）
create or replace function public.release_renewal_reminder(p_user_id uuid, p_period_end timestamptz)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.subscriptions
  set renewal_reminded_for = null
  where user_id = p_user_id and renewal_reminded_for = p_period_end;
$$;
comment on function public.release_renewal_reminder(uuid, timestamptz) is
  '送れなかった更新の前のお知らせの記録を戻す（ワーカーだけ。設計判断 133）';

revoke all on function public.claim_renewal_reminders(integer, integer) from public, anon, authenticated;
revoke all on function public.release_renewal_reminder(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.claim_renewal_reminders(integer, integer) to service_role;
grant execute on function public.release_renewal_reminder(uuid, timestamptz) to service_role;
