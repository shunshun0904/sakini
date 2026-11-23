-- =============================================================================
-- サービスの段階（運営が管理画面で切り替える。初期値は事前登録）
--   prelaunch：事前登録。登録・あなたのAIの作成・サンプル会話・シェア・友だちの招待はできる。
--              AIマッチング（日次バッチ）はまだ始めない
--   beta     ：β版。AIマッチングを始め、本マッチング後のメッセージを含め、全員がすべての機能を無料で使える
--   live     ：正式公開。料金あり（女性は無料、女性以外は本マッチング後のメッセージに有料会員が必要）
-- =============================================================================
insert into public.service_settings (key, value, description)
values (
  'service_phase',
  '"prelaunch"',
  'サービスの段階。prelaunch（事前登録：AIマッチングはまだ）、beta（β版：全員がすべて無料）、live（正式公開：料金あり）。運営が管理画面で切り替える'
)
on conflict (key) do nothing;

-- 今の段階（未ログインの画面でも使う）。読めない・知らない値のときは料金ありとして扱う
create or replace function public.service_phase()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (
      select s.value #>> '{}'
      from public.service_settings s
      where s.key = 'service_phase' and s.value #>> '{}' in ('prelaunch', 'beta', 'live')
    ),
    'live'
  );
$$;
revoke all on function public.service_phase() from public;
grant execute on function public.service_phase() to anon, authenticated, service_role;

-- メッセージの権利：事前登録とβ版の間は全員。正式公開の後は、女性か有料会員
create or replace function public.can_message()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.service_phase() <> 'live'
  or coalesce(
    (select p.gender = 'female' from public.profiles p where p.user_id = (select auth.uid())),
    false
  )
  or exists (
    select 1 from public.subscriptions s
    where s.user_id = (select auth.uid())
      and s.status in ('active', 'trialing', 'past_due')
  );
$$;

-- 理由に beta（事前登録・β版の間は全員無料）を加える
create or replace function public.messaging_access()
returns table (
  allowed boolean,
  reason text,                 -- female（女性は無料）/ subscribed（有料会員）/ beta（β版は全員無料）/ none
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
           when public.service_phase() <> 'live' then 'beta'
           else 'none'
         end,
         s.status,
         s.current_period_end,
         coalesce(s.cancel_at_period_end, false)
  from public.profiles p
  left join public.subscriptions s on s.user_id = p.user_id
  where p.user_id = (select auth.uid());
$$;

-- 段階の切り替え（管理画面の API が、運営者であることを確かめてから service role で呼ぶ）。前の段階を返す。
-- 事前登録の間はAIマッチングがないため、事前登録の間に受け取った「AIの会話が増える」特典（女性の友だち紹介）は、
-- 事前登録が終わるときに、その日から数え直す（1つにつき30日。いくつもあれば続けてつなぐ）
create or replace function public.set_service_phase(p_phase text, p_operator uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_previous text;
begin
  if p_phase is null or p_phase not in ('prelaunch', 'beta', 'live') then
    raise exception 'unknown service phase: %', p_phase using errcode = '22023';
  end if;

  select s.value #>> '{}' into v_previous
  from public.service_settings s
  where s.key = 'service_phase'
  for update;
  v_previous := case when v_previous in ('prelaunch', 'beta', 'live') then v_previous else 'live' end;

  insert into public.service_settings (key, value, description, updated_by)
  values (
    'service_phase',
    to_jsonb(p_phase),
    'サービスの段階。prelaunch（事前登録：AIマッチングはまだ）、beta（β版：全員がすべて無料）、live（正式公開：料金あり）。運営が管理画面で切り替える',
    p_operator
  )
  on conflict (key) do update set value = excluded.value, updated_by = excluded.updated_by;

  if v_previous = 'prelaunch' and p_phase <> 'prelaunch' then
    update public.referral_rewards r
    set ai_bonus_until = now() + make_interval(days => (30 * ranked.n)::integer)
    from (
      select id, row_number() over (partition by user_id order by created_at, id) as n
      from public.referral_rewards
      where kind = 'ai_bonus' and status = 'applied'
    ) ranked
    where r.id = ranked.id;
  end if;

  return v_previous;
end;
$$;
revoke all on function public.set_service_phase(text, uuid) from public, anon, authenticated;
grant execute on function public.set_service_phase(text, uuid) to service_role;
