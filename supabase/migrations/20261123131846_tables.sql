-- =============================================================================
-- サキニ：テーブル（設計書「データモデル」の15テーブル）
--   plan_limits, service_settings, profiles, age_verifications, questionnaire_answers,
--   photos, agent_personas, agent_sessions, agent_messages, agent_judgments,
--   proposals, matches, messages, reports, blocks
-- 行単位のアクセス制御は 20261123000003_rls.sql にまとめる。
-- =============================================================================

-- -----------------------------------------------------------------------------
-- plan_limits：プランごとの上限値（K、T、提案の有効期限）。初回は free の1行だけ
-- -----------------------------------------------------------------------------
create table public.plan_limits (
  plan text primary key,
  daily_sessions integer not null check (daily_sessions >= 0),        -- K：1人1日あたりの会話上限
  max_turns integer not null check (max_turns between 2 and 100),     -- T：1回の会話の最大ターン数
  proposal_ttl_hours integer not null check (proposal_ttl_hours > 0), -- 提案の有効期限（時間）
  updated_at timestamptz not null default now()
);
comment on table public.plan_limits is 'プランごとの上限値。課金を足すときは行を追加する';

insert into public.plan_limits (plan, daily_sessions, max_turns, proposal_ttl_hours)
values ('free', 3, 12, 72);

create trigger plan_limits_set_updated_at
  before update on public.plan_limits
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- service_settings：サービス全体の設定（提供エリア、日次のトークン上限など）
-- -----------------------------------------------------------------------------
create table public.service_settings (
  key text primary key,
  value jsonb not null,
  description text,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users (id) on delete set null
);
comment on table public.service_settings is 'サービス全体の設定。運営のみ参照・変更する';

insert into public.service_settings (key, value, description) values
  ('service_area_prefectures', '["11", "12", "13", "14"]',
   '提供エリアの都道府県コード（JIS X 0401）。初回は一都三県（埼玉・千葉・東京・神奈川）'),
  ('daily_token_limit', '10000000',
   '1日に使うLLMトークン（入力＋出力）の上限。運営の予算から決めて調整する'),
  ('token_alert_ratio', '0.8',
   '日次のトークン上限に対してこの割合を超えたら運営に通知する'),
  ('judgment_score_threshold', '0.6',
   'エージェントの判定でOKとみなすscoreの下限。公開後の本人承認率を見て調整する'),
  ('report_suspend_threshold', '3',
   'この件数の通報を受けた利用者を、運営の確認までエージェント会話の対象から外す（閾値は未決）');

create trigger service_settings_set_updated_at
  before update on public.service_settings
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- profiles：利用者の基本情報と状態。待機リストは status = waitlisted で表す
-- -----------------------------------------------------------------------------
create table public.profiles (
  user_id uuid primary key references auth.users (id) on delete cascade,
  display_name text check (char_length(display_name) between 1 and 20),
  gender public.gender,
  seeking_gender public.gender,
  birth_date date check (birth_date >= date '1900-01-01'),
  -- 都道府県コード（JIS X 0401 の2桁、"01"〜"47"）
  prefecture text check (prefecture ~ '^(0[1-9]|[1-3][0-9]|4[0-7])$'),
  plan text not null default 'free' references public.plan_limits (plan),
  status public.profile_status not null default 'onboarding',
  age_verified_at timestamptz,
  consented_at timestamptz,
  terms_version text,
  -- 以下は設計書の主なカラムに加えたもの
  questionnaire_completed_at timestamptz,          -- 質問票の必須項目をすべて回答した日時
  email_notifications boolean not null default true, -- 提案・マッチのメール通知
  deleted_at timestamptz,                          -- 退会日時
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table public.profiles is '利用者の基本情報と状態';
comment on column public.profiles.status is 'onboarding / waitlisted / active / paused / banned / deleted';

create index profiles_status_prefecture_idx on public.profiles (status, prefecture);

create trigger profiles_set_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- age_verifications：年齢確認の審査記録。画像は審査後に削除し、記録は残す
-- -----------------------------------------------------------------------------
create table public.age_verifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (user_id) on delete cascade,
  document_type public.document_type not null,
  storage_path text,                 -- 非公開バケット id-documents 内のパス。画像削除後は null
  status public.review_status not null default 'pending',
  reviewed_by uuid references auth.users (id) on delete set null,
  reviewed_at timestamptz,
  reject_reason text,
  image_deleted_at timestamptz,
  created_at timestamptz not null default now(),
  constraint age_verifications_review_consistency check (
    (status = 'pending' and reviewed_at is null)
    or (status <> 'pending' and reviewed_at is not null)
  ),
  constraint age_verifications_reject_reason check (
    status <> 'rejected' or reject_reason is not null
  )
);
comment on table public.age_verifications is '年齢確認の審査記録（書類の種類、審査日時、審査者）';

-- 審査待ちは1人1件まで
create unique index age_verifications_one_pending_idx
  on public.age_verifications (user_id) where status = 'pending';
create index age_verifications_queue_idx on public.age_verifications (status, created_at);

-- -----------------------------------------------------------------------------
-- questionnaire_answers：質問票の回答。設問の定義は packages/shared にある
-- -----------------------------------------------------------------------------
create table public.questionnaire_answers (
  user_id uuid not null references public.profiles (user_id) on delete cascade,
  question_id text not null check (question_id ~ '^[a-z][a-z0-9_]{0,63}$'),
  answer jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, question_id)
);
comment on table public.questionnaire_answers is '質問票の回答（1設問1行）';

create trigger questionnaire_answers_set_updated_at
  before update on public.questionnaire_answers
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- photos：プロフィール写真。運営の確認を通ったものだけを相手に見せる
-- -----------------------------------------------------------------------------
create table public.photos (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (user_id) on delete cascade,
  storage_path text not null unique, -- 非公開バケット photos 内のパス
  sort_order smallint not null default 0 check (sort_order between 0 and 9),
  review_status public.review_status not null default 'pending',
  reviewed_by uuid references auth.users (id) on delete set null,
  reviewed_at timestamptz,
  reject_reason text,
  created_at timestamptz not null default now()
);
comment on table public.photos is 'プロフィール写真（任意）';

create index photos_user_idx on public.photos (user_id, sort_order);
create index photos_review_queue_idx on public.photos (review_status, created_at);

-- -----------------------------------------------------------------------------
-- agent_personas：質問票から生成したエージェント設定。バージョンを持つ
-- -----------------------------------------------------------------------------
create table public.agent_personas (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (user_id) on delete cascade,
  version integer not null check (version >= 1),
  persona_text text not null,
  hard_constraints jsonb not null default '{}'::jsonb,
  style jsonb not null default '{}'::jsonb,
  is_active boolean not null default true,
  generator_name text not null,    -- どの生成器で作ったか（研究開発での比較用）
  generator_version text not null,
  created_at timestamptz not null default now(),
  unique (user_id, version)
);
comment on table public.agent_personas is '質問票から生成したエージェント設定';

-- 有効なペルソナは1人1つ
create unique index agent_personas_one_active_idx
  on public.agent_personas (user_id) where is_active;

-- -----------------------------------------------------------------------------
-- agent_sessions：エージェント同士の会話1回分
-- -----------------------------------------------------------------------------
create table public.agent_sessions (
  id uuid primary key default gen_random_uuid(),
  user_a uuid not null references public.profiles (user_id) on delete cascade,
  user_b uuid not null references public.profiles (user_id) on delete cascade,
  persona_a_id uuid references public.agent_personas (id) on delete set null,
  persona_b_id uuid references public.agent_personas (id) on delete set null,
  engine_name text not null,
  engine_version text not null,
  status public.session_status not null default 'queued',
  token_usage jsonb not null default '{}'::jsonb,
  error text,
  attempt integer not null default 0,   -- リトライ回数
  run_date date not null default current_date, -- 実行した日次バッチの日付
  started_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz not null default now(),
  constraint agent_sessions_distinct_users check (user_a <> user_b)
);
comment on table public.agent_sessions is 'エージェント同士の会話1回分';

-- 同じペアの再会話防止（設計書の一意制約）
create unique index agent_sessions_pair_uniq
  on public.agent_sessions (least(user_a, user_b), greatest(user_a, user_b));
create index agent_sessions_status_idx on public.agent_sessions (status, run_date);
create index agent_sessions_user_a_idx on public.agent_sessions (user_a);
create index agent_sessions_user_b_idx on public.agent_sessions (user_b);

-- -----------------------------------------------------------------------------
-- agent_messages：会話ログ
-- -----------------------------------------------------------------------------
create table public.agent_messages (
  id bigint generated always as identity primary key,
  session_id uuid not null references public.agent_sessions (id) on delete cascade,
  turn integer not null check (turn >= 0),
  speaker public.session_side not null,
  content text not null,
  created_at timestamptz not null default now(),
  unique (session_id, turn)
);
comment on table public.agent_messages is 'エージェント同士の会話ログ';

-- -----------------------------------------------------------------------------
-- agent_judgments：各エージェントが自分の本人の立場で下した判定
-- -----------------------------------------------------------------------------
create table public.agent_judgments (
  session_id uuid not null references public.agent_sessions (id) on delete cascade,
  side public.session_side not null,
  decision public.judgment_decision not null,
  score numeric(4, 3) not null check (score between 0 and 1),
  reasons jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  primary key (session_id, side)
);
comment on table public.agent_judgments is '各エージェントの判定（decision, score, reasons）';

-- -----------------------------------------------------------------------------
-- proposals：利用者ごとのマッチ提案（1セッションにつき当事者2人分の2行）
-- -----------------------------------------------------------------------------
create table public.proposals (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.agent_sessions (id) on delete cascade,
  user_id uuid not null references public.profiles (user_id) on delete cascade,
  counterpart_id uuid not null references public.profiles (user_id) on delete cascade,
  status public.proposal_status not null default 'pending',
  likeness_rating smallint check (likeness_rating between 1 and 5), -- 本人らしさ（5段階）
  expires_at timestamptz not null,
  responded_at timestamptz,
  created_at timestamptz not null default now(),
  unique (session_id, user_id),
  constraint proposals_distinct_users check (user_id <> counterpart_id)
);
comment on table public.proposals is '利用者ごとのマッチ提案';

create index proposals_user_status_idx on public.proposals (user_id, status, created_at desc);
create index proposals_expiry_idx on public.proposals (status, expires_at);

-- -----------------------------------------------------------------------------
-- matches：双方承認で成立したマッチ
-- -----------------------------------------------------------------------------
create table public.matches (
  id uuid primary key default gen_random_uuid(),
  user_a uuid not null references public.profiles (user_id) on delete cascade,
  user_b uuid not null references public.profiles (user_id) on delete cascade,
  session_id uuid not null unique references public.agent_sessions (id) on delete cascade,
  status public.match_status not null default 'active',
  created_at timestamptz not null default now(),
  closed_at timestamptz,
  constraint matches_distinct_users check (user_a <> user_b)
);
comment on table public.matches is '双方が「会ってみたい」と答えて成立したマッチ';

create index matches_user_a_idx on public.matches (user_a, status);
create index matches_user_b_idx on public.matches (user_b, status);

-- -----------------------------------------------------------------------------
-- messages：人間同士のメッセージ（挿入と Realtime の購読で実現）
-- -----------------------------------------------------------------------------
create table public.messages (
  id uuid primary key default gen_random_uuid(),
  match_id uuid not null references public.matches (id) on delete cascade,
  sender_id uuid not null references public.profiles (user_id) on delete cascade,
  body text not null check (char_length(body) between 1 and 2000),
  created_at timestamptz not null default now()
);
comment on table public.messages is '人間同士のメッセージ。運営が中身を見るのは通報時に限る';

create index messages_match_created_idx on public.messages (match_id, created_at);

-- -----------------------------------------------------------------------------
-- reports / blocks：通報とブロック
-- -----------------------------------------------------------------------------
create table public.reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid not null references public.profiles (user_id) on delete cascade,
  reported_id uuid not null references public.profiles (user_id) on delete cascade,
  match_id uuid references public.matches (id) on delete set null,
  reason text not null check (char_length(reason) between 1 and 2000),
  status public.report_status not null default 'open',
  resolved_by uuid references auth.users (id) on delete set null,
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  constraint reports_distinct_users check (reporter_id <> reported_id)
);
comment on table public.reports is '通報（作成は利用者、参照は運営者）';

create index reports_status_idx on public.reports (status, created_at);
create index reports_reported_idx on public.reports (reported_id);

create table public.blocks (
  blocker_id uuid not null references public.profiles (user_id) on delete cascade,
  blocked_id uuid not null references public.profiles (user_id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  constraint blocks_distinct_users check (blocker_id <> blocked_id)
);
comment on table public.blocks is 'ブロック（作成は利用者、参照は運営者）。ブロック関係の組は以後ペアにしない';

create index blocks_blocked_idx on public.blocks (blocked_id);
