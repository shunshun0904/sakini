-- =============================================================================
-- サキニ：「私らしくない」（設計判断 251）
-- 自分のAIの発言を読んだ本人が、「こう言ってほしい」を1行残す。次にあなたのAIを作り直すとき（夜の日次バッチの前）に、
-- 話し方（agent_personas.style の requests）へ入れ、新しいお相手との会話から使う
--   ・お相手の画面には出さない（人物像の文 persona_text には入れない。人物像の文はお相手に見えるため）
--   ・残すのは希望の文だけで、元の発言は写さない（お相手の名前や話が、ほかの人との会話に入らないように）
--   ・新しい5つまで。6つ目を残すと、いちばん古いものを消す。同じ発言には1つ（書き直すと置き換わる）
--   ・AI への指示の書き込みと連絡先は、ワーカーが話し方へ入れる前に落とす（質問票の自由記述と同じ）
--   ・本人がいつでも消せる。退会で消す
-- =============================================================================

create table public.voice_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (user_id) on delete cascade,
  session_id uuid references public.agent_sessions (id) on delete set null,
  turn integer not null,
  request text not null check (char_length(request) between 1 and 60 and request !~ '[[:cntrl:]]'),
  created_at timestamptz not null default now(),
  constraint voice_requests_message_unique unique (user_id, session_id, turn)
);
comment on table public.voice_requests is
  '「私らしくない」：自分のAIの発言を読んだ本人が残した「こう言ってほしい」の1行（新しい5つまで。設計判断 251）';
comment on column public.voice_requests.turn is '希望を残した発言の番号（agent_messages.turn）';

create index voice_requests_session_id_idx on public.voice_requests (session_id);

alter table public.voice_requests enable row level security;
revoke all on public.voice_requests from anon, authenticated;
grant select, delete on public.voice_requests to authenticated;
grant all on public.voice_requests to service_role;

create policy voice_requests_select_own on public.voice_requests
  for select to authenticated using (user_id = (select auth.uid()));
comment on policy voice_requests_select_own on public.voice_requests is '本人の希望だけを読める';
create policy voice_requests_delete_own on public.voice_requests
  for delete to authenticated using (user_id = (select auth.uid()));
comment on policy voice_requests_delete_own on public.voice_requests is '本人の希望だけを消せる';

-- 残したとき・消したときに、あなたのAIを「古い」とみなす（夜の日次バッチが会話の前に作り直す）
create trigger voice_requests_touch_profile
  after insert or update of request or delete on public.voice_requests
  for each row execute function private.touch_answers_updated_at();

-- -----------------------------------------------------------------------------
-- 残す（本人だけ。自分の側の AI の、見えている発言にだけ残せる）
-- -----------------------------------------------------------------------------
create function public.add_voice_request(p_session_id uuid, p_turn integer, p_request text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me uuid := (select auth.uid());
  v_request text := btrim(regexp_replace(coalesce(p_request, ''), '[[:space:][:cntrl:]]+', ' ', 'g'));
  v_id uuid;
begin
  if v_me is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if char_length(v_request) not between 1 and 60 then
    raise exception 'invalid voice request' using errcode = '22023';
  end if;
  if not exists (
    select 1
    from public.agent_messages m
    join public.agent_sessions s on s.id = m.session_id
    join public.proposals p on p.session_id = s.id and p.user_id = v_me
    join public.profiles me on me.user_id = v_me and me.status in ('active', 'paused')
    where m.session_id = p_session_id
      and m.turn = p_turn
      and m.visible_at <= now()
      and (p.opens_at is null or p.opens_at <= now())
      and m.speaker::text = case when s.user_a = v_me then 'a' else 'b' end
  ) then
    raise exception 'message not found' using errcode = 'P0002';
  end if;

  -- 同じ人の分を1つずつ行う（同時に送っても、5つを超えないように）
  perform pg_advisory_xact_lock(hashtextextended('voice_requests:' || v_me::text, 0));
  insert into public.voice_requests (user_id, session_id, turn, request, created_at)
  values (v_me, p_session_id, p_turn, v_request, clock_timestamp())
  on conflict (user_id, session_id, turn)
    do update set request = excluded.request, created_at = clock_timestamp()
  returning id into v_id;
  delete from public.voice_requests r
  where r.user_id = v_me
    and r.id <> v_id
    and r.id not in (
      select k.id from public.voice_requests k
      where k.user_id = v_me and k.id <> v_id
      order by k.created_at desc, k.id
      limit 4
    );
  return v_id;
end;
$$;
revoke all on function public.add_voice_request(uuid, integer, text) from public, anon;
grant execute on function public.add_voice_request(uuid, integer, text) to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 退会したら消す（退会は profiles を消さず、状態を deleted にするので、外部キーの on delete cascade では消えない）
-- -----------------------------------------------------------------------------
create function private.delete_voice_requests_on_withdrawal()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.voice_requests where user_id = new.user_id;
  return null;
end;
$$;
revoke all on function private.delete_voice_requests_on_withdrawal() from public;

create trigger profiles_voice_requests_on_withdrawal
  after update of status on public.profiles
  for each row
  when (new.status = 'deleted' and old.status <> 'deleted')
  execute function private.delete_voice_requests_on_withdrawal();

insert into private.rate_limit_rules (name, max_count, window_seconds, description) values
  ('voiceRequest', 20, 86400, '「私らしくない」の希望を残す（1日に20回まで。設計判断 251）');
