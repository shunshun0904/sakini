-- =============================================================================
-- 女性の友だち紹介の特典を「60日間、毎晩のAIの会話が2倍」にする（オーナーの判断 2026-12-03。設計判断 164）
--
-- * これまで：30日間、毎晩のAIの会話が1回増える（1晩に最大3回→4回）
-- * これから：60日間、毎晩のAIの会話が2倍（1晩に最大3回→6回）
--   - 何倍にするかはワーカー（batch.py の REFERRAL_AI_BONUS_MULTIPLIER）が決める。DB で変えるのは日数だけ
--   - grant_referral_reward()：特典の期間を60日にする（特典の期間中なら、その終わりから60日延ばす）
--   - set_service_phase()：事前登録の間に受け取った特典を、事前登録が終わる日から数え直すとき、1つにつき60日にする
-- * すでに作った特典の期間は延ばさない（事前登録の間に受け取った特典は、事前登録が終わる日に
--   set_service_phase() が60日ずつ数え直す）
-- * 規約（第7条）の「一定期間のAIによる会話の回数の追加」の範囲なので、規約は変えない
-- * 数字は packages/shared/src/referral.ts の REFERRAL_AI_BONUS_DAYS と合わせる
-- =============================================================================

comment on table public.referral_rewards is
  '紹介の特典（1つの紹介につき、紹介した人と招待された人の最大2行）。free_month は Web のサーバーが Stripe に適用する（checkout_session_id は申し込み中の予約、stripe_reference は適用した残高取引やサブスクリプション）。ai_bonus は ai_bonus_until まで毎晩の会話が2倍になる（設計判断 164）';

-- -----------------------------------------------------------------------------
-- 紹介の成立と特典（前の版は 20261123190000_referrals.sql。変えたのは女性の特典の日数だけ）
-- -----------------------------------------------------------------------------
create or replace function private.grant_referral_reward(
  p_invitee uuid,
  p_user uuid,
  p_role text,
  p_gender public.gender
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_until timestamptz;
begin
  if p_gender = 'female' then
    -- 60日間、毎晩のAIの会話が2倍になる（何倍にするかはワーカーが決める）。
    -- すでに特典の期間中なら、その終わりから延ばす
    select max(ai_bonus_until) into v_until
    from public.referral_rewards
    where user_id = p_user and kind = 'ai_bonus' and status = 'applied';
    insert into public.referral_rewards
      (invitee_id, user_id, role, kind, status, ai_bonus_until, applied_at)
    values
      (p_invitee, p_user, p_role, 'ai_bonus', 'applied',
       greatest(coalesce(v_until, now()), now()) + interval '60 days', now())
    on conflict (invitee_id, role) do nothing;
  else
    -- 1か月無料。Stripe への適用は Web のサーバーが行う
    insert into public.referral_rewards (invitee_id, user_id, role, kind)
    values (p_invitee, p_user, p_role, 'free_month')
    on conflict (invitee_id, role) do nothing;
  end if;
end;
$$;
revoke all on function private.grant_referral_reward(uuid, uuid, text, public.gender) from public;

-- -----------------------------------------------------------------------------
-- 段階の切り替え（前の版は 20261123200000_service_phase.sql。変えたのは数え直す日数だけ）。
-- 管理画面の API が、運営者であることを確かめてから service role で呼ぶ。前の段階を返す。
-- 事前登録の間はAIマッチングがないため、事前登録の間に受け取った「AIの会話が増える」特典（女性の友だち紹介）は、
-- 事前登録が終わるときに、その日から数え直す（1つにつき60日。いくつもあれば続けてつなぐ）
-- -----------------------------------------------------------------------------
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
    set ai_bonus_until = now() + make_interval(days => (60 * ranked.n)::integer)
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
