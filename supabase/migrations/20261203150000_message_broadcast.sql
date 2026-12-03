-- =============================================================================
-- サキニ：やり取りの受け取りを Realtime の Broadcast（非公開チャンネル）に移す（設計判断 179。設計判断 176 の続き）
--
-- これまでは、やり取りの画面（Web・アプリ）が Postgres Changes で messages の INSERT・UPDATE を受け取っていた。
-- Postgres Changes は、変更1件ごとに購読している人の数だけ RLS を確かめ、1本の流れで処理するため、
-- 手元の負荷試験で購読500人のとき毎秒 約50通で頭打ちになった（設計判断 176）。
-- これからは、messages のトリガーが Realtime の Broadcast で「メッセージの id」だけを送り、画面はその id の
-- メッセージを RLS 付きで読み直す（本文・注意・非表示の状態は、これまでどおり messages の RLS で守る）。
--   - 送り先は、本マッチングの1人ずつのチャンネル chat:{本マッチングの id}:{受け取る人の id}（非公開）
--   - 新しいメッセージ（message_created）は、お相手のチャンネルにだけ送る（送った本人の画面は、送ったときに
--     受け取った行で足りる。Realtime の件数は1通で最大2件のまま。ほかの端末は、画面を開いた・前に戻ったときに取り直す）
--   - 運営の非表示と、その取り消し（message_updated）は、2人のチャンネルに送る
--   - 本文は Realtime に流さない（realtime.messages に3日ほど残るため。非表示にした元の本文も残さない）。
--     realtime.broadcast_changes は変更前の行（非表示にした元の本文を含む）まで送るので使わない
--   - 受け取れるのは、自分の id で終わるチャンネルだけ（realtime.messages の RLS）。送る（insert）決まりは作らないので、
--     利用者からは送れない
-- 公開チャンネル（Realtime Settings の「Allow public access」）は、この変更と新しい画面を出した後に、オーナーが
-- Supabase の画面で切る（手順は docs/deployment.md の 2.）
-- =============================================================================

-- -----------------------------------------------------------------------------
-- メッセージが届いた・変わったことを、本マッチングの2人のチャンネルへ知らせる。
-- 知らせが送れなくても、メッセージの書き込みは止めない。realtime.send も失敗を警告にとどめるが
-- （本番では Realtime に誰もつないでいない間、realtime.messages の日ごとの置き場所がなく、毎回そうなる）、
-- realtime.send は Supabase の Realtime が書き換える関数なので、ここでも失敗を受け止める
-- -----------------------------------------------------------------------------
create or replace function private.broadcast_message_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_a uuid;
  v_user_b uuid;
  v_user uuid;
  v_event text;
begin
  v_event := case when tg_op = 'INSERT' then 'message_created' else 'message_updated' end;
  select m.user_a, m.user_b into v_user_a, v_user_b
  from public.matches m
  where m.id = new.match_id;
  if not found then
    return null;
  end if;

  begin
    foreach v_user in array array[v_user_a, v_user_b] loop
      -- 新しいメッセージは、送った本人には送らない
      if tg_op = 'UPDATE' or v_user is distinct from new.sender_id then
        perform realtime.send(
          jsonb_build_object('id', new.id),
          v_event,
          'chat:' || new.match_id::text || ':' || v_user::text,
          true
        );
      end if;
    end loop;
  exception
    when others then
      raise warning 'broadcast_message_change: %', sqlerrm;
  end;
  return null;
end;
$$;
comment on function private.broadcast_message_change() is
  'メッセージが届いた・変わったことを、本マッチングの2人のチャンネル（chat:{本マッチング}:{受け取る人}）へ id だけ知らせる（設計判断 179）';
revoke all on function private.broadcast_message_change() from public, anon, authenticated;

create trigger messages_broadcast_insert
  after insert on public.messages
  for each row execute function private.broadcast_message_change();

-- 画面に出す列（本文・非表示・注意）が変わったときだけ知らせる
create trigger messages_broadcast_update
  after update of body, hidden_at, caution on public.messages
  for each row
  when (
    old.body is distinct from new.body
    or old.hidden_at is distinct from new.hidden_at
    or old.caution is distinct from new.caution
  )
  execute function private.broadcast_message_change();

-- -----------------------------------------------------------------------------
-- 受け取り：ログインした本人の id で終わるチャンネルだけ（Realtime が購読のときに、この決まりで確かめる）
-- -----------------------------------------------------------------------------
create policy chat_receive on realtime.messages
  for select
  to authenticated
  using (
    extension = 'broadcast'
    and topic = (select realtime.topic())
    and topic ~ (
      '^chat:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:'
      || (select auth.uid())::text || '$'
    )
  );
comment on policy chat_receive on realtime.messages is
  'やり取りの受け取り：ログインした本人の id で終わるチャンネル（chat:{本マッチング}:{本人}）の Broadcast だけを受け取れる。送る決まりはない（設計判断 179）';

-- -----------------------------------------------------------------------------
-- Postgres Changes では配らない（どの画面も使わなくなった）
-- -----------------------------------------------------------------------------
do $$
begin
  if exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'messages'
  ) then
    alter publication supabase_realtime drop table public.messages;
  end if;
end;
$$;
