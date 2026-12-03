// メッセージの負荷試験（手元の Supabase だけで動かす。費用はかからない。設計判断 176・179）。
// 架空の利用者を2人ずつ本マッチングさせ、アプリ・Web のやり取りの画面と同じ流れを、全員が画面を開いたままの形で流す。
//   - 画面を開く：既読にして、自分が受け取る非公開のチャンネル（chat:{本マッチング}:{自分}）を購読する
//     （Realtime の Broadcast）。購読できたら、それまでの分を取り直す。購読に失敗したら、間を空けて購読し直す
//   - 送る：RLS 付きで messages に直接書く（回数制限と注意の判定と、知らせのトリガーも通る）
//   - 受け取る：DB のトリガーから届いた知らせ（メッセージの id だけ）の分を RLS 付きで読み直し、そのたびに既読にする
// 送ってからお相手の画面に出るまで（知らせが届いて読み直すまで）の時間・届かなかった数・失敗の数を出す。
//
//   使い方（pnpm db:start のあと。psql が要る）:
//     pnpm --filter @sakini/web load:messages --pairs 100 --interval 10 --duration 60
//
//   --pairs         組の数（Realtime の接続は2倍）。既定 50
//   --interval      1人が送る間隔の平均（秒）。既定 10。回数制限（1人30通/分）があるので2秒より短くできない
//   --duration      送り続ける時間（秒）。既定 60
//   --join-rate     1秒に購読を始める人数。既定 50
//   --drain         送り終えてから、届くのを待つ時間（秒）。既定 10
//   --no-mark-read  受け取っても既読にしない
//   --keep          終わっても利用者を消さない（次の実行の前には消す）
//   --json          結果を JSON で書き出すファイル
//
// 手元の値（URL・鍵・JWT の秘密・DB）は supabase status から読む。URL が 127.0.0.1・localhost でなければ止まる。
// ログインの回数制限に当たらないよう、利用者のトークンは手元の JWT の秘密で作る（ログインの画面は通らない）。
// 利用者のメールは loadtest-msg-*@example.invalid（日次バッチの負荷試験 apps/worker/evals/load の利用者は消さない）。
// 手元の Realtime の上限は Supabase の Pro より低い。上げ方と結果の読み方は docs/deployment.md の「メッセージの負荷試験」
import { execFileSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { writeFileSync } from "node:fs";
import { monitorEventLoopDelay, performance } from "node:perf_hooks";
import { parseArgs } from "node:util";
import { createClient } from "@supabase/supabase-js";

const REPO_ROOT = new URL("../../../", import.meta.url);
const EMAIL_PATTERN = "loadtest-msg-%@example.invalid";
const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);
// アプリと Web が送ったあとと、知らせを受けて読み直す列（@sakini/shared の CHAT_MESSAGE_COLUMNS と同じ）
const CHAT_MESSAGE_COLUMNS = "id, sender_id, body, created_at, hidden_at, caution";
// 新しいメッセージの知らせの名前と、受け取るチャンネル（@sakini/shared の CHAT_EVENTS・chatTopic と同じ）
const CHAT_CREATED_EVENT = "message_created";
const chatTopic = (matchId, userId) => `chat:${matchId}:${userId}`;
// 購読に続けて失敗したら、その人はあきらめる（アプリは画面を開いている間ずっと試す）
const MAX_JOIN_FAILURES = 5;
// 送る文（注意の判定に当たらない、ふつうのやり取り）
const BODIES = [
  "こんにちは。今日はいい天気ですね。",
  "週末はどんなふうに過ごしましたか？",
  "おすすめのカフェがあれば教えてください。",
  "最近読んだ本がおもしろかったです。",
  "お仕事おつかれさまです。",
  "山歩きの話、もっと聞きたいです。",
  "コーヒーは浅煎りと深煎り、どちらが好きですか？",
  "ありがとうございます。また話しましょう。",
];

function fail(message) {
  console.error(message);
  process.exit(1);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// --- 設定 -----------------------------------------------------------------------------------
let options;
try {
  options = parseArgs({
    // pnpm から `--` 付きで呼ばれても読めるようにする
    args: process.argv.slice(2).filter((arg, i) => !(i === 0 && arg === "--")),
    options: {
      pairs: { type: "string", default: "50" },
      interval: { type: "string", default: "10" },
      duration: { type: "string", default: "60" },
      "join-rate": { type: "string", default: "50" },
      drain: { type: "string", default: "10" },
      "no-mark-read": { type: "boolean", default: false },
      keep: { type: "boolean", default: false },
      json: { type: "string" },
    },
  }).values;
} catch (e) {
  fail(e.message);
}

function numberOption(name, min, max) {
  const value = Number(options[name]);
  if (!Number.isFinite(value) || value < min || value > max) {
    fail(`--${name} は ${min}〜${max} の数にしてください`);
  }
  return value;
}
const PAIRS = Math.floor(numberOption("pairs", 1, 5000));
const INTERVAL_MS = numberOption("interval", 2, 3600) * 1000;
const DURATION_MS = numberOption("duration", 5, 3600) * 1000;
const JOIN_RATE = numberOption("join-rate", 1, 1000);
const DRAIN_MS = numberOption("drain", 1, 600) * 1000;
const MARK_READ = !options["no-mark-read"];

// --- 手元の Supabase ------------------------------------------------------------------------
function localStatus() {
  let out;
  try {
    out = execFileSync("npx", ["supabase", "status", "-o", "env"], {
      cwd: REPO_ROOT,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
  } catch {
    fail("手元の Supabase の値を読めませんでした（pnpm db:start で動かしてください）");
  }
  const env = {};
  for (const line of out.split("\n")) {
    const m = /^([A-Z0-9_]+)="?(.*?)"?$/.exec(line.trim());
    if (m) env[m[1]] = m[2];
  }
  return env;
}

const status = localStatus();
const API_URL = status.API_URL;
const API_KEY = status.PUBLISHABLE_KEY || status.ANON_KEY;
const JWT_SECRET = status.JWT_SECRET;
const DB_URL = status.DB_URL;
if (!API_URL || !API_KEY || !JWT_SECRET || !DB_URL) {
  fail("supabase status に API_URL・PUBLISHABLE_KEY・JWT_SECRET・DB_URL がありません");
}
for (const [name, value] of [
  ["API_URL", API_URL],
  ["DB_URL", DB_URL],
]) {
  let host = "";
  try {
    host = new URL(value).hostname;
  } catch {
    // 下で止める
  }
  if (!LOCAL_HOSTS.has(host)) {
    fail(`${name} が手元（127.0.0.1・localhost）ではないので止めました：${host || "読めない値"}`);
  }
}

function psql(sql) {
  try {
    return execFileSync("psql", [DB_URL, "-v", "ON_ERROR_STOP=1", "-qAt", "-f", "-"], {
      input: sql,
      encoding: "utf8",
      stdio: ["pipe", "pipe", "pipe"],
    }).trim();
  } catch (e) {
    if (e.code === "ENOENT")
      fail("psql が見つかりません（PostgreSQL のクライアントを入れてください）");
    throw new Error(`psql：${e.stderr || e.message}`);
  }
}

/** 手元の Realtime の上限（Supabase の Pro は、接続500・1秒の件数500・1秒の購読500） */
function realtimeLimits() {
  try {
    const row = psql(
      `select json_build_object('connections', max_concurrent_users,
         'eventsPerSecond', max_events_per_second, 'joinsPerSecond', max_joins_per_second)
       from _realtime.tenants limit 1;`,
    );
    return row ? JSON.parse(row) : null;
  } catch {
    return null;
  }
}

/** 入れた利用者を消す（プロフィール・会話・本マッチング・メッセージは、利用者に付いて消える） */
function removeUsers() {
  const out = psql(`
begin;
delete from private.rate_limit_events e using auth.users u
  where u.email like '${EMAIL_PATTERN}' and e.key = 'messages:' || u.id::text;
with gone as (delete from auth.users where email like '${EMAIL_PATTERN}' returning 1)
select count(*) from gone;
commit;`);
  return Number(out || 0);
}

/** 2人ずつ本マッチングした利用者を入れる。本マッチングの id と2人を返す */
function seedPairs(pairs) {
  // 全員を女性にする（正式公開の段階でも、有料会員なしでメッセージを送れる）
  const out = psql(`
begin;
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                        raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000', gen_random_uuid(), 'authenticated', 'authenticated',
       format('loadtest-msg-%s@example.invalid', lpad(i::text, 5, '0')), '', now(),
       '{"provider":"email","providers":["email"]}', '{}', now(), now()
from generate_series(1, ${pairs * 2}) i;
update public.profiles p
set display_name = '負荷試験' || ltrim(substring(u.email from 'loadtest-msg-([0-9]+)@'), '0'),
    gender = 'female', seeking_gender = 'male', birth_date = '1995-06-15', prefecture = '13',
    status = 'active', age_verified_at = now(), email_notifications = false,
    push_notifications = false
from auth.users u
where u.id = p.user_id and u.email like '${EMAIL_PATTERN}';
with numbered as (
  select id, row_number() over (order by email) as n
  from auth.users where email like '${EMAIL_PATTERN}'
), sessions as (
  insert into public.agent_sessions (user_a, user_b, engine_name, engine_version, status, run_date,
                                     started_at, finished_at)
  select a.id, b.id, 'loadtest', '0', 'done', current_date, now(), now()
  from numbered a join numbered b on b.n = a.n + 1
  where a.n % 2 = 1
  returning id, user_a, user_b
)
insert into public.matches (user_a, user_b, session_id, status)
select user_a, user_b, id, 'active' from sessions;
commit;
select coalesce(json_agg(json_build_object('id', m.id, 'a', m.user_a, 'b', m.user_b)), '[]')
from public.matches m join auth.users u on u.id = m.user_a
where u.email like '${EMAIL_PATTERN}';`);
  return JSON.parse(out);
}

/** 利用者のアクセストークン（手元の JWT の秘密で作る。中身はログインで出るものと同じ形） */
function accessToken(userId) {
  const now = Math.floor(Date.now() / 1000);
  const part = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const head = part({ alg: "HS256", typ: "JWT" });
  const body = part({
    iss: `${API_URL}/auth/v1`,
    aud: "authenticated",
    role: "authenticated",
    sub: userId,
    iat: now,
    exp: now + 6 * 60 * 60,
    aal: "aal1",
    is_anonymous: false,
  });
  const signature = createHmac("sha256", JWT_SECRET).update(`${head}.${body}`).digest("base64url");
  return `${head}.${body}.${signature}`;
}

// --- 測るもの -------------------------------------------------------------------------------
const sent = new Map(); // メッセージの id → { at: 送り始めた時刻, listening: お相手が購読していたか }
const signaled = new Map(); // メッセージの id → お相手に知らせが届いた時刻
const received = new Map(); // メッセージの id → お相手が読み直せた時刻（画面に出る時刻）
const insertMs = [];
const fetchMs = [];
const markReadMs = [];
const joinMs = [];
const failures = new Map(); // 失敗の内容 → 回数
const counts = { deliveries: 0, own: 0, duplicates: 0, drops: 0, rejoins: 0, cautions: 0 };
let stopping = false;

function countFailure(what) {
  failures.set(what, (failures.get(what) ?? 0) + 1);
}

function markRead(user) {
  const startedAt = performance.now();
  void user.client.rpc("mark_match_read", { p_match_id: user.matchId }).then(({ error }) => {
    if (error) countFailure(`既読：${error.message}`);
    else markReadMs.push(performance.now() - startedAt);
  });
}

async function catchUp(user) {
  const { error } = await user.client
    .from("messages")
    .select(CHAT_MESSAGE_COLUMNS)
    .eq("match_id", user.matchId)
    .order("created_at")
    .limit(200);
  if (error) countFailure(`取り直し：${error.message}`);
}

/** 知らせが届いたら、アプリと同じく、その id のメッセージを RLS 付きで読み直す */
async function onSignal(user, message) {
  const at = performance.now();
  counts.deliveries += 1;
  const id = message?.payload?.id;
  if (typeof id !== "string") {
    countFailure("知らせ：メッセージの id がない");
    return;
  }
  if (signaled.has(id)) {
    counts.duplicates += 1;
    return;
  }
  signaled.set(id, at);
  const { data, error } = await user.client
    .from("messages")
    .select(CHAT_MESSAGE_COLUMNS)
    .eq("id", id)
    .eq("match_id", user.matchId)
    .maybeSingle();
  if (error || !data) {
    countFailure(`読み直し：${error ? error.message : "見つからない"}`);
    return;
  }
  fetchMs.push(performance.now() - at);
  if (data.sender_id === user.id) {
    counts.own += 1;
    return;
  }
  received.set(id, performance.now());
  if (MARK_READ) markRead(user);
}

/** やり取りの画面を開く（既読にして購読する）。購読できたら true */
function openRoom(user) {
  return new Promise((resolve) => {
    const startedAt = performance.now();
    let settled = false;
    let failed = 0;
    const subscribe = async () => {
      if (stopping) return;
      // アプリと同じく、トークンを Realtime に渡してから購読する（渡す前だと匿名として扱われ、断られる）
      await user.client.realtime.setAuth();
      if (stopping) return;
      const channel = user.client
        .channel(chatTopic(user.matchId, user.id), { config: { private: true } })
        .on("broadcast", { event: CHAT_CREATED_EVENT }, (m) => void onSignal(user, m))
        .subscribe((state, err) => {
          if (stopping) return;
          if (state === "SUBSCRIBED") {
            user.listening = true;
            failed = 0;
            if (settled) {
              counts.rejoins += 1;
            } else {
              settled = true;
              joinMs.push(performance.now() - startedAt);
              resolve(true);
            }
            void catchUp(user);
          } else if (state === "CHANNEL_ERROR" || state === "TIMED_OUT") {
            countFailure(`購読：${state}${err?.message ? `（${err.message}）` : ""}`);
            if (user.listening) counts.drops += 1;
            user.listening = false;
            void user.client.removeChannel(channel);
            if (!settled && failed + 1 >= MAX_JOIN_FAILURES) {
              settled = true;
              resolve(false);
              return;
            }
            // アプリと同じく、間を空けて購読し直す（1秒、2秒、4秒…最大30秒）
            setTimeout(() => void subscribe(), Math.min(30_000, 1_000 * 2 ** failed));
            failed += 1;
          }
        });
    };
    markRead(user);
    void subscribe();
  });
}

/** 送り続ける（間隔は平均 --interval 秒。前の送信が終わってから数える） */
async function chat(user, partner, until) {
  const first = Math.random() * INTERVAL_MS;
  if (performance.now() + first >= until) return;
  await sleep(first);
  for (;;) {
    const body = BODIES[Math.floor(Math.random() * BODIES.length)];
    const startedAt = performance.now();
    const listening = partner.listening;
    const { data, error } = await user.client
      .from("messages")
      .insert({ match_id: user.matchId, sender_id: user.id, body })
      .select(CHAT_MESSAGE_COLUMNS)
      .single();
    if (error) {
      countFailure(`送信：${error.message}`);
    } else {
      insertMs.push(performance.now() - startedAt);
      sent.set(data.id, { at: startedAt, listening });
      if (data.caution) counts.cautions += 1;
    }
    const wait = INTERVAL_MS * (0.5 + Math.random());
    if (performance.now() + wait >= until) return;
    await sleep(wait);
  }
}

function percentile(sorted, q) {
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1))];
}

function stats(values) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const round = (v) => Math.round(v);
  return {
    count: sorted.length,
    p50: round(percentile(sorted, 0.5)),
    p95: round(percentile(sorted, 0.95)),
    p99: round(percentile(sorted, 0.99)),
    max: round(sorted[sorted.length - 1]),
  };
}

const ms = (s) => (s ? `p50 ${s.p50}ms・p95 ${s.p95}ms・p99 ${s.p99}ms・最大 ${s.max}ms` : "なし");
const n = (v) => v.toLocaleString("ja-JP");

// --- 流す -----------------------------------------------------------------------------------
const limits = realtimeLimits();
const connections = PAIRS * 2;
const expectedPerSecond = (connections * 1000) / INTERVAL_MS;
console.log("== メッセージの負荷試験（手元の Supabase） ==");
console.log(
  `組 ${n(PAIRS)}（接続 ${n(connections)}）・1人が送る間隔 平均${INTERVAL_MS / 1000}秒・送る時間 ${DURATION_MS / 1000}秒・購読の開始 ${JOIN_RATE}人/秒・${MARK_READ ? "受け取ったら既読にする" : "既読にしない"}`,
);
console.log(
  `見込み：送信 約${expectedPerSecond.toFixed(1)}通/秒、Realtime の配信 約${expectedPerSecond.toFixed(1)}件/秒（知らせはお相手にだけ届く）`,
);
if (limits) {
  console.log(
    `手元の Realtime の上限：接続 ${limits.connections}・1秒の件数 ${limits.eventsPerSecond}・1秒の購読 ${limits.joinsPerSecond}（Supabase の Pro は 500・500・500）`,
  );
  if (connections > limits.connections) {
    console.warn(
      `※ 接続 ${connections} が手元の上限 ${limits.connections} を超えます（超えた分は購読できません）`,
    );
  }
}

const leftover = removeUsers();
if (leftover > 0) console.log(`前の実行の利用者を消しました：${n(leftover)}人`);
const matches = seedPairs(PAIRS);
const users = [];
for (const m of matches) {
  users.push({ id: m.a, matchId: m.id }, { id: m.b, matchId: m.id });
}
const byId = new Map(users.map((u) => [u.id, u]));
for (const m of matches) {
  byId.get(m.a).partner = byId.get(m.b);
  byId.get(m.b).partner = byId.get(m.a);
}
for (const user of users) {
  const token = accessToken(user.id);
  user.listening = false;
  user.client = createClient(API_URL, API_KEY, { accessToken: async () => token });
}
console.log(`利用者を入れました：${n(users.length)}人・本マッチング ${n(matches.length)}組`);

const loopDelay = monitorEventLoopDelay({ resolution: 10 });
loopDelay.enable();

// 画面を開く（--join-rate 人/秒）
const joinStartedAt = performance.now();
const perTick = Math.max(1, Math.round(JOIN_RATE / 10));
const opening = [];
for (let i = 0; i < users.length; i += perTick) {
  for (const user of users.slice(i, i + perTick)) opening.push(openRoom(user));
  if (i + perTick < users.length) await sleep(100);
}
const joined = (await Promise.all(opening)).filter(Boolean).length;
const joinSeconds = (performance.now() - joinStartedAt) / 1000;
console.log(`購読：${n(joined)}/${n(users.length)}人（${joinSeconds.toFixed(1)}秒）`);

// 送り合う
const sendStartedAt = performance.now();
const until = sendStartedAt + DURATION_MS;
await Promise.all(users.map((user) => chat(user, user.partner, until)));
const sendSeconds = (performance.now() - sendStartedAt) / 1000;
const deliveriesWhileSending = counts.deliveries;
await sleep(DRAIN_MS);
stopping = true;
loopDelay.disable();

// --- 結果 -----------------------------------------------------------------------------------
const deliveryMs = [];
const signalMs = [];
let lost = 0;
let notListening = 0;
for (const [id, { at, listening }] of sent) {
  const signal = signaled.get(id);
  if (signal !== undefined) signalMs.push(signal - at);
  const got = received.get(id);
  if (got !== undefined) deliveryMs.push(got - at);
  else if (listening) lost += 1;
  else notListening += 1;
}
const result = {
  settings: {
    pairs: PAIRS,
    connections,
    intervalSeconds: INTERVAL_MS / 1000,
    durationSeconds: DURATION_MS / 1000,
    joinRate: JOIN_RATE,
    markRead: MARK_READ,
    localRealtimeLimits: limits,
  },
  subscribe: {
    joined,
    users: users.length,
    seconds: Number(joinSeconds.toFixed(1)),
    latency: stats(joinMs),
    drops: counts.drops,
    rejoins: counts.rejoins,
  },
  send: {
    ok: sent.size,
    perSecond: Number((sent.size / sendSeconds).toFixed(1)),
    latency: stats(insertMs),
    cautions: counts.cautions,
  },
  delivery: {
    delivered: deliveryMs.length,
    lost,
    notListening,
    duplicates: counts.duplicates,
    own: counts.own,
    latency: stats(deliveryMs),
    signalLatency: stats(signalMs),
    fetchLatency: stats(fetchMs),
    realtimeEvents: counts.deliveries,
    realtimeEventsPerSecond: Number((deliveriesWhileSending / sendSeconds).toFixed(1)),
  },
  markRead: stats(markReadMs),
  failures: Object.fromEntries(failures),
  eventLoopDelayMs: {
    p99: Math.round(loopDelay.percentile(99) / 1e6),
    max: Math.round(loopDelay.max / 1e6),
  },
};

console.log("");
console.log(
  `購読：${n(joined)}/${n(users.length)}人。始めてから SUBSCRIBED まで ${ms(result.subscribe.latency)}。途中で切れた ${counts.drops}回・購読し直した ${counts.rejoins}回`,
);
console.log(
  `送信：${n(sent.size)}通（${result.send.perSecond}通/秒）。insert の時間 ${ms(result.send.latency)}`,
);
console.log(
  `お相手に届いた：${n(deliveryMs.length)}/${n(sent.size)}通（届かなかった ${n(lost)}通・お相手が購読していなかった ${n(notListening)}通・重複 ${counts.duplicates}）`,
);
console.log(`送り始めてからお相手の画面に出るまで：${ms(result.delivery.latency)}`);
console.log(
  `  うち知らせが届くまで：${ms(result.delivery.signalLatency)}／知らせから読み直すまで：${ms(result.delivery.fetchLatency)}`,
);
console.log(
  `Realtime が配った件数：${n(counts.deliveries)}件（送っている間 ${result.delivery.realtimeEventsPerSecond}件/秒。自分の分 ${counts.own}件）`,
);
console.log(`既読の更新：${MARK_READ ? ms(result.markRead) : "しない"}`);
console.log(
  failures.size === 0
    ? "失敗：なし"
    : `失敗：${[...failures].map(([what, times]) => `${what} ${times}回`).join("、")}`,
);
console.log(
  `この試験のプロセスの遅れ（イベントループ）：p99 ${result.eventLoopDelayMs.p99}ms・最大 ${result.eventLoopDelayMs.max}ms（大きいと、測った時間に手元の遅れが混じる）`,
);
if (options.json) {
  writeFileSync(options.json, `${JSON.stringify(result, null, 2)}\n`);
  console.log(`結果を書き出しました：${options.json}`);
}

// --- 片付け ---------------------------------------------------------------------------------
await Promise.all(users.map((user) => user.client.removeAllChannels()));
if (options.keep) {
  console.log("利用者を残しました（--keep。次の実行の前に消します）");
} else {
  console.log(`利用者を消しました：${n(removeUsers())}人`);
}
process.exit(0);
