-- =============================================================================
-- サキニ：β版の声を集める（Notion #30・設計判断 94）
--   4つの入口の声を feedback に残し、運営の画面「利用者の声」で読む。
--     home        ホームから送るご意見（種類と本文）
--     after_match 本マッチングのあとの一言（AIの会話はお相手を選ぶのに役立ったか。1〜5。答えないこともできる）
--     withdrawal  退会の理由（選んだ理由と一言）。利用者と結び付けずに残す（user_id は入れない）
--     contact     問い合わせの「ご意見・ご要望」（ログインしていれば user_id を入れる）
--   ホームのご意見と本マッチングのあとの一言は本人が書き、退会のときに消す（purge_user_data）。
--   退会の理由と問い合わせは、サーバー（service role）だけが書く
-- =============================================================================

create type public.feedback_source as enum ('home', 'after_match', 'withdrawal', 'contact');

create table public.feedback (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.profiles (user_id) on delete cascade,
  source public.feedback_source not null,
  category text check (category is null or char_length(category) <= 40),
  reasons text[] not null default '{}' check (cardinality(reasons) <= 20),
  rating smallint check (rating between 1 and 5),
  body text check (body is null or char_length(body) <= 2000),
  match_id uuid references public.matches (id) on delete cascade,
  created_at timestamptz not null default now(),
  -- 入口ごとの形
  constraint feedback_home_shape check (
    source <> 'home' or (user_id is not null and category is not null and body is not null)
  ),
  constraint feedback_after_match_shape check (
    source <> 'after_match' or (user_id is not null and match_id is not null)
  ),
  constraint feedback_withdrawal_anonymous check (source <> 'withdrawal' or user_id is null)
);
comment on table public.feedback is
  'β版の声（ホームのご意見・本マッチングのあとの一言・退会の理由・問い合わせのご意見。設計判断 94）';

-- 本マッチングのあとの一言は、1つの本マッチングにつき1回
create unique index feedback_after_match_once_idx
  on public.feedback (user_id, match_id) where source = 'after_match';
create index feedback_source_created_idx on public.feedback (source, created_at desc);

alter table public.feedback enable row level security;
revoke all on public.feedback from anon, authenticated;
grant select, insert on public.feedback to authenticated;
grant select, insert, delete on public.feedback to service_role;

-- 本人は、自分のご意見と一言だけを読める（本マッチングのあとの一言を、もう答えたかを知るため）
create policy feedback_select_own
  on public.feedback for select to authenticated
  using (user_id = (select auth.uid()));
comment on policy feedback_select_own on public.feedback is '本人が送ったご意見と一言だけを参照';

-- 本人が書けるのは、ホームのご意見と、自分が当事者の本マッチングへの一言だけ
create policy feedback_insert_own
  on public.feedback for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and reasons = '{}'
    and (
      (source = 'home' and match_id is null and rating is null)
      or (
        source = 'after_match' and category is null
        and exists (
          select 1 from public.matches m
          where m.id = feedback.match_id and (select auth.uid()) in (m.user_a, m.user_b)
        )
      )
    )
  );
comment on policy feedback_insert_own on public.feedback is
  '本人がホームのご意見と、自分の本マッチングへの一言を送る（退会の理由と問い合わせはサーバーだけ）';

-- -----------------------------------------------------------------------------
-- 退会：ご意見と一言も消す（前の版は 20261123210000_face_check.sql。最後の feedback の削除だけを足した）
-- -----------------------------------------------------------------------------
create or replace function public.purge_user_data(p_user_id uuid)
returns table (bucket text, path text)
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform 1 from public.profiles where user_id = p_user_id for update;
  if not found then
    raise exception 'profile not found' using errcode = 'P0002';
  end if;

  return query
    select 'photos'::text, ph.storage_path from public.photos ph where ph.user_id = p_user_id
    union all
    select 'id-documents'::text, av.storage_path
    from public.age_verifications av
    where av.user_id = p_user_id and av.storage_path is not null
    union all
    select 'id-documents'::text, av.selfie_path
    from public.age_verifications av
    where av.user_id = p_user_id and av.selfie_path is not null;

  delete from public.photos where user_id = p_user_id;
  delete from public.questionnaire_answers where user_id = p_user_id;
  delete from public.agent_personas where user_id = p_user_id;
  delete from public.selfie_challenges where user_id = p_user_id;

  -- 審査待ちは取り下げにする（審査記録は残す）
  update public.age_verifications
  set status = 'rejected', reviewed_at = now(), reject_reason = '退会により取り下げ'
  where user_id = p_user_id and status = 'pending';

  update public.age_verifications
  set storage_path = null, selfie_path = null, image_deleted_at = coalesce(image_deleted_at, now())
  where user_id = p_user_id and (storage_path is not null or selfie_path is not null);

  update public.proposals
  set status = 'expired'
  where (user_id = p_user_id or counterpart_id = p_user_id) and status = 'pending';

  update public.matches
  set status = 'closed', closed_at = now()
  where p_user_id in (user_a, user_b) and status = 'active';

  update public.profiles
  set display_name = null,
      gender = null,
      seeking_gender = null,
      birth_date = null,
      prefecture = null,
      questionnaire_completed_at = null,
      email_notifications = false,
      status = 'deleted',
      deleted_at = now()
  where user_id = p_user_id;

  -- 本人が送ったご意見と一言（本文に本人のことが書かれていることがあるため。退会の理由は、もともと結び付けない）
  delete from public.feedback where user_id = p_user_id;
end;
$$;

revoke all on function public.purge_user_data(uuid) from public, anon, authenticated;
grant execute on function public.purge_user_data(uuid) to service_role;
