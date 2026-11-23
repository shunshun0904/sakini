-- =============================================================================
-- サキニ：権限と RLS（設計書「データモデル」の「利用者からの参照（RLS）」列）
--   1. 全テーブルで RLS を有効化
--   2. anon / authenticated の権限をいったん外し、必要な操作と列だけを GRANT
--   3. 行は RLS ポリシーで絞る
-- service role（Next.js のサーバー側と Python ワーカー）は RLS を越えて読み書きする。
-- =============================================================================

alter table public.plan_limits enable row level security;
alter table public.service_settings enable row level security;
alter table public.profiles enable row level security;
alter table public.age_verifications enable row level security;
alter table public.questionnaire_answers enable row level security;
alter table public.photos enable row level security;
alter table public.agent_personas enable row level security;
alter table public.agent_sessions enable row level security;
alter table public.agent_messages enable row level security;
alter table public.agent_judgments enable row level security;
alter table public.proposals enable row level security;
alter table public.matches enable row level security;
alter table public.messages enable row level security;
alter table public.reports enable row level security;
alter table public.blocks enable row level security;

revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;

-- -----------------------------------------------------------------------------
-- plan_limits：参照のみ
-- -----------------------------------------------------------------------------
grant select on public.plan_limits to authenticated;

create policy plan_limits_select_authenticated
  on public.plan_limits for select to authenticated
  using (true);
comment on policy plan_limits_select_authenticated on public.plan_limits is 'ログイン済みなら参照できる';

-- -----------------------------------------------------------------------------
-- service_settings：運営のみ
-- -----------------------------------------------------------------------------
grant select, update (value, updated_by) on public.service_settings to authenticated;

create policy service_settings_select_operator
  on public.service_settings for select to authenticated
  using ((select public.is_operator()));
comment on policy service_settings_select_operator on public.service_settings is '運営者のみ参照';

create policy service_settings_update_operator
  on public.service_settings for update to authenticated
  using ((select public.is_operator()))
  with check ((select public.is_operator()));
comment on policy service_settings_update_operator on public.service_settings is '運営者のみ更新';

-- -----------------------------------------------------------------------------
-- profiles：本人のみ読み書き。plan、status、居住地、生年月日、同意・審査の記録はサーバーだけが変更する
-- -----------------------------------------------------------------------------
grant select on public.profiles to authenticated;
grant update (display_name, gender, seeking_gender, email_notifications) on public.profiles to authenticated;

create policy profiles_select_own
  on public.profiles for select to authenticated
  using (user_id = (select auth.uid()));
comment on policy profiles_select_own on public.profiles is '本人のみ参照';

create policy profiles_update_own
  on public.profiles for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
comment on policy profiles_update_own on public.profiles is '本人のみ更新';

-- -----------------------------------------------------------------------------
-- age_verifications：本人は作成と状態の参照のみ
-- -----------------------------------------------------------------------------
grant select on public.age_verifications to authenticated;
grant insert (user_id, document_type, storage_path) on public.age_verifications to authenticated;

create policy age_verifications_select_own
  on public.age_verifications for select to authenticated
  using (user_id = (select auth.uid()));
comment on policy age_verifications_select_own on public.age_verifications is '本人のみ参照';

create policy age_verifications_insert_own_pending
  on public.age_verifications for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and status = 'pending'
    and storage_path like (select auth.uid())::text || '/%'
    and exists (
      select 1 from public.profiles p
      where p.user_id = (select auth.uid())
        and p.status in ('onboarding', 'active', 'paused')
        and p.consented_at is not null
        and p.prefecture is not null
        and p.age_verified_at is null
    )
  );
comment on policy age_verifications_insert_own_pending on public.age_verifications is '本人が自分のフォルダの画像で審査待ちとして作成';

-- -----------------------------------------------------------------------------
-- questionnaire_answers：本人のみ読み書き
-- -----------------------------------------------------------------------------
grant select, insert, update, delete on public.questionnaire_answers to authenticated;

create policy questionnaire_answers_select_own
  on public.questionnaire_answers for select to authenticated
  using (user_id = (select auth.uid()));
comment on policy questionnaire_answers_select_own on public.questionnaire_answers is '本人のみ参照';

create policy questionnaire_answers_insert_own
  on public.questionnaire_answers for insert to authenticated
  with check (user_id = (select auth.uid()));
comment on policy questionnaire_answers_insert_own on public.questionnaire_answers is '本人のみ作成';

create policy questionnaire_answers_update_own
  on public.questionnaire_answers for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
comment on policy questionnaire_answers_update_own on public.questionnaire_answers is '本人のみ更新';

create policy questionnaire_answers_delete_own
  on public.questionnaire_answers for delete to authenticated
  using (user_id = (select auth.uid()));
comment on policy questionnaire_answers_delete_own on public.questionnaire_answers is '本人のみ削除';

-- -----------------------------------------------------------------------------
-- photos：本人と、提案中・マッチ中の相手（承認済みのみ）
-- -----------------------------------------------------------------------------
grant select, delete on public.photos to authenticated;
grant insert (user_id, storage_path, sort_order) on public.photos to authenticated;
grant update (sort_order) on public.photos to authenticated;

create policy photos_select_own_or_counterpart
  on public.photos for select to authenticated
  using (
    user_id = (select auth.uid())
    or (
      review_status = 'approved'
      and (
        exists (
          select 1 from public.proposals pr
          where pr.user_id = (select auth.uid())
            and pr.counterpart_id = photos.user_id
            and pr.status in ('pending', 'accepted')
        )
        or exists (
          select 1 from public.matches m
          where m.status = 'active'
            and (
              (m.user_a = (select auth.uid()) and m.user_b = photos.user_id)
              or (m.user_b = (select auth.uid()) and m.user_a = photos.user_id)
            )
        )
      )
    )
  );
comment on policy photos_select_own_or_counterpart on public.photos is '本人の写真と、提案中・マッチ中の相手の承認済み写真を参照';

create policy photos_insert_own
  on public.photos for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and review_status = 'pending'
    and storage_path like (select auth.uid())::text || '/%'
  );
comment on policy photos_insert_own on public.photos is '本人が自分のフォルダの画像で作成';

create policy photos_update_own
  on public.photos for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
comment on policy photos_update_own on public.photos is '本人が並び順を更新';

create policy photos_delete_own
  on public.photos for delete to authenticated
  using (user_id = (select auth.uid()));
comment on policy photos_delete_own on public.photos is '本人が削除';

-- -----------------------------------------------------------------------------
-- agent_personas：本人のみ参照（作成はワーカー）
-- -----------------------------------------------------------------------------
grant select on public.agent_personas to authenticated;

create policy agent_personas_select_own
  on public.agent_personas for select to authenticated
  using (user_id = (select auth.uid()));
comment on policy agent_personas_select_own on public.agent_personas is '本人のみ参照';

-- -----------------------------------------------------------------------------
-- agent_sessions / agent_messages：提案が作られた後、当事者のみ
-- （エージェントの判定で落ちたペアは本人に知らせない）
-- -----------------------------------------------------------------------------
grant select on public.agent_sessions to authenticated;
grant select on public.agent_messages to authenticated;

create policy agent_sessions_select_after_proposal
  on public.agent_sessions for select to authenticated
  using (
    exists (
      select 1 from public.proposals p
      where p.session_id = agent_sessions.id
        and p.user_id = (select auth.uid())
    )
  );
comment on policy agent_sessions_select_after_proposal on public.agent_sessions is '提案が作られた後、当事者のみ参照';

create policy agent_messages_select_after_proposal
  on public.agent_messages for select to authenticated
  using (
    exists (
      select 1 from public.proposals p
      where p.session_id = agent_messages.session_id
        and p.user_id = (select auth.uid())
    )
  );
comment on policy agent_messages_select_after_proposal on public.agent_messages is '提案が作られた後、当事者のみ参照';

-- -----------------------------------------------------------------------------
-- agent_judgments：自分側の判定のみ
-- -----------------------------------------------------------------------------
grant select on public.agent_judgments to authenticated;

create policy agent_judgments_select_own_side
  on public.agent_judgments for select to authenticated
  using (
    exists (
      select 1
      from public.proposals p
      join public.agent_sessions s on s.id = p.session_id
      where p.session_id = agent_judgments.session_id
        and p.user_id = (select auth.uid())
        and (
          (agent_judgments.side = 'a' and s.user_a = (select auth.uid()))
          or (agent_judgments.side = 'b' and s.user_b = (select auth.uid()))
        )
    )
  );
comment on policy agent_judgments_select_own_side on public.agent_judgments is '提案が作られた後、自分側の判定のみ参照';

-- -----------------------------------------------------------------------------
-- proposals：本人宛てのみ（回答は POST /api/proposals/{id}/respond 経由）
-- -----------------------------------------------------------------------------
grant select on public.proposals to authenticated;

create policy proposals_select_own
  on public.proposals for select to authenticated
  using (user_id = (select auth.uid()));
comment on policy proposals_select_own on public.proposals is '本人宛てのみ参照';

-- -----------------------------------------------------------------------------
-- matches：当事者のみ
-- -----------------------------------------------------------------------------
grant select on public.matches to authenticated;

create policy matches_select_participant
  on public.matches for select to authenticated
  using ((select auth.uid()) in (user_a, user_b));
comment on policy matches_select_participant on public.matches is '当事者のみ参照';

-- -----------------------------------------------------------------------------
-- messages：マッチの当事者のみ。送信は成立中のマッチだけ
-- -----------------------------------------------------------------------------
grant select on public.messages to authenticated;
grant insert (match_id, sender_id, body) on public.messages to authenticated;

create policy messages_select_participant
  on public.messages for select to authenticated
  using (
    exists (
      select 1 from public.matches m
      where m.id = messages.match_id
        and (select auth.uid()) in (m.user_a, m.user_b)
    )
  );
comment on policy messages_select_participant on public.messages is 'マッチの当事者のみ参照';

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
  );
comment on policy messages_insert_participant_active on public.messages is '成立中のマッチの当事者だけが自分名義で送信';

-- -----------------------------------------------------------------------------
-- reports / blocks：作成のみ（参照は運営者）。相手は提案かマッチで関わった人に限る
-- -----------------------------------------------------------------------------
grant select on public.reports to authenticated;
grant insert (reporter_id, reported_id, match_id, reason) on public.reports to authenticated;
grant select on public.blocks to authenticated;
grant insert (blocker_id, blocked_id) on public.blocks to authenticated;

create policy reports_select_operator
  on public.reports for select to authenticated
  using ((select public.is_operator()));
comment on policy reports_select_operator on public.reports is '運営者のみ参照';

create policy reports_insert_related
  on public.reports for insert to authenticated
  with check (
    reporter_id = (select auth.uid())
    and (
      exists (
        select 1 from public.proposals p
        where p.user_id = (select auth.uid()) and p.counterpart_id = reports.reported_id
      )
      or exists (
        select 1 from public.matches m
        where (m.user_a = (select auth.uid()) and m.user_b = reports.reported_id)
           or (m.user_b = (select auth.uid()) and m.user_a = reports.reported_id)
      )
    )
  );
comment on policy reports_insert_related on public.reports is '提案かマッチで関わった相手を本人名義で通報';

create policy blocks_select_operator
  on public.blocks for select to authenticated
  using ((select public.is_operator()));
comment on policy blocks_select_operator on public.blocks is '運営者のみ参照';

create policy blocks_insert_related
  on public.blocks for insert to authenticated
  with check (
    blocker_id = (select auth.uid())
    and (
      exists (
        select 1 from public.proposals p
        where p.user_id = (select auth.uid()) and p.counterpart_id = blocks.blocked_id
      )
      or exists (
        select 1 from public.matches m
        where (m.user_a = (select auth.uid()) and m.user_b = blocks.blocked_id)
           or (m.user_b = (select auth.uid()) and m.user_a = blocks.blocked_id)
      )
    )
  );
comment on policy blocks_insert_related on public.blocks is '提案かマッチで関わった相手を本人名義でブロック';
