-- =============================================================================
-- メッセージの注意（設計判断 79。詐欺・勧誘の対策）
-- オーナーの判断（2026-11-24）：送信はそのまま通し、受け取った人に、そのメッセージへの注意と通報の案内を出し、
-- 運営に知らせる。見つけ方は言葉と URL の決まりで、外部の AI にはメッセージを送らない。
-- 同意画面のメッセージの確認への同意（message_review。設計判断 77）の範囲で行う。
--   money   ：お金・投資・副業の話（投資詐欺・ロマンス詐欺の手口）
--   external：外部のサービスや URL への誘導
-- 送るときに DB で判定するので、Web とアプリで同じ結果になり、利用者は値を変えられない
-- =============================================================================

create type public.message_caution as enum ('money', 'external');

alter table public.messages add column caution public.message_caution;
comment on column public.messages.caution is
  '送るときに DB が付ける注意（money：お金・投資の話、external：外部への誘導）。受け取った人の画面に注意を出す';

-- 本文から注意の種類を決める（お金・投資の話を先に見る）。決まりは言葉と URL だけで、外へは送らない
create or replace function public.detect_message_caution(p_body text)
returns public.message_caution
language sql
immutable
set search_path = ''
as $$
  select case
    when p_body ~* '(投資|副業|仮想通貨|暗号資産|ビットコイン|bitcoin|usdt|イーサリアム|バイナリー|資産運用|利回り|元本保証|必ず儲|絶対に?儲|儲かる|稼げる|送金|振り?込|入金|お金を貸|貸して(ほしい|欲しい|くれ|もらえ)|借金|ギフトカード|電子マネー|プリペイドカード|口座番号|手数料を(払|振))'
      then 'money'::public.message_caution
    when p_body ~* '(https?://|www\.|line\.me|lin\.ee|(line|ライン)\s*の?\s*id|(line|ライン)\s*を?\s*(交換|教え)|(line|ライン)\s*で\s*(話|はな|やり取り|やりとり|連絡|続き)|テレグラム|telegram|whatsapp|ワッツアップ|カカオ|kakao|wechat)'
      then 'external'::public.message_caution
    else null
  end;
$$;
comment on function public.detect_message_caution(text) is
  'メッセージの注意の種類を、言葉と URL の決まりで決める（設計判断 79）';

create or replace function private.set_message_caution()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.caution := public.detect_message_caution(new.body);
  return new;
end;
$$;

create trigger messages_caution
  before insert on public.messages
  for each row execute function private.set_message_caution();

-- 運営が注意のメッセージを確かめた記録（ok：問題なし、hidden：非表示にした）。service role だけが扱う
create table public.message_caution_reviews (
  message_id uuid primary key references public.messages (id) on delete cascade,
  decision text not null check (decision in ('ok', 'hidden')),
  reviewed_by uuid references auth.users (id) on delete set null,
  reviewed_at timestamptz not null default now()
);
comment on table public.message_caution_reviews is
  '運営が注意のメッセージを確かめた記録（設計判断 79）。運営への通知と管理画面の一覧は、記録のないものを数える';

alter table public.message_caution_reviews enable row level security;
revoke all on public.message_caution_reviews from anon, authenticated;
grant all on public.message_caution_reviews to service_role;

-- -----------------------------------------------------------------------------
-- 運営への通知（20261124110000_ops_alerts.sql から、注意のメッセージを足す）
-- -----------------------------------------------------------------------------
alter table public.ops_alerts drop constraint ops_alerts_kind_check;
alter table public.ops_alerts add constraint ops_alerts_kind_check
  check (kind in ('report_spike', 'review_backlog', 'message_caution'));

create or replace function public.claim_ops_alerts(p_now timestamptz default now())
returns table (
  kind text,
  item_count integer,
  age_count integer,
  photo_count integer,
  oldest_at timestamptz,
  threshold integer,
  window_hours integer,
  notified_at timestamptz
)
language sql
security definer
set search_path = ''
as $$
  with settings as (
    select
      coalesce((select (value #>> '{}')::int from public.service_settings
                where key = 'report_spike_threshold'), 5) as spike_threshold,
      coalesce((select (value #>> '{}')::int from public.service_settings
                where key = 'report_spike_window_hours'), 24) as spike_window,
      coalesce((select (value #>> '{}')::int from public.service_settings
                where key = 'review_backlog_hours'), 24) as backlog_hours,
      coalesce((select (value #>> '{}')::int from public.service_settings
                where key = 'ops_alert_cooldown_hours'), 24) as cooldown_hours
  ),
  spike as (
    select 'report_spike'::text as kind,
           count(r.id)::integer as item_count,
           0 as age_count,
           0 as photo_count,
           min(r.created_at) as oldest_at,
           s.spike_threshold as threshold,
           s.spike_window as window_hours
    from settings s
    left join public.reports r
      on r.created_at > p_now - make_interval(hours => s.spike_window)
    group by s.spike_threshold, s.spike_window
  ),
  backlog as (
    select 'review_backlog'::text as kind,
           (b.age_count + b.photo_count)::integer as item_count,
           b.age_count,
           b.photo_count,
           least(b.oldest_age, b.oldest_photo) as oldest_at,
           s.backlog_hours as threshold,
           s.backlog_hours as window_hours
    from settings s
    cross join lateral (
      select
        (select count(*)::integer from public.age_verifications a
         where a.status = 'pending'
           and a.created_at <= p_now - make_interval(hours => s.backlog_hours)) as age_count,
        (select count(*)::integer from public.photos ph
         where ph.review_status = 'pending'
           and ph.created_at <= p_now - make_interval(hours => s.backlog_hours)) as photo_count,
        (select min(a.created_at) from public.age_verifications a
         where a.status = 'pending'
           and a.created_at <= p_now - make_interval(hours => s.backlog_hours)) as oldest_age,
        (select min(ph.created_at) from public.photos ph
         where ph.review_status = 'pending'
           and ph.created_at <= p_now - make_interval(hours => s.backlog_hours)) as oldest_photo
    ) b
  ),
  -- 注意が出たメッセージのうち、運営がまだ確かめていないもの（非表示にしたものは除く。設計判断 79）
  cautions as (
    select 'message_caution'::text as kind,
           count(m.id)::integer as item_count,
           0 as age_count,
           0 as photo_count,
           min(m.created_at) as oldest_at,
           1 as threshold,
           0 as window_hours
    from public.messages m
    where m.caution is not null
      and m.hidden_at is null
      and not exists (select 1 from public.message_caution_reviews r where r.message_id = m.id)
  ),
  due as (
    select * from spike where item_count >= threshold
    union all
    select * from backlog where item_count > 0
    union all
    select * from cautions where item_count > 0
  ),
  claimed as (
    insert into public.ops_alerts as o (kind, last_sent_at)
    select d.kind, p_now from due d
    on conflict (kind) do update
      set last_sent_at = excluded.last_sent_at
      where o.last_sent_at <= p_now - make_interval(hours => (select cooldown_hours from settings))
    returning o.kind, o.last_sent_at
  )
  select d.kind, d.item_count, d.age_count, d.photo_count, d.oldest_at, d.threshold, d.window_hours,
         c.last_sent_at
  from due d
  join claimed c on c.kind = d.kind
  order by d.kind;
$$;


comment on function public.claim_ops_alerts(timestamptz) is
  '運営への通知（通報の急増・審査の滞留・注意のメッセージ）のうち、送るべきものを取り出して記録する（ワーカーだけが使う）';
