// Google Play の審査用アカウントと、運営が作る架空のお相手を用意する（設計判断 76）。
// 何度流しても同じ状態に作り直す（審査の人が退会・ブロック・通報を試したあとも、次の審査で使える）。
// 審査に出す前に、毎回流す。
//
//   使い方（本番の値を環境変数で渡す。パスワードは12文字以上）:
//     cd apps/web
//     NEXT_PUBLIC_SUPABASE_URL=https://<ref>.supabase.co SUPABASE_SECRET_KEY=<secret キー> \
//     REVIEW_ACCOUNT_EMAIL=review@<ドメイン> REVIEW_ACCOUNT_PASSWORD=<パスワード> \
//       node scripts/review-account.mjs
//   ローカル: REVIEW_ACCOUNT_EMAIL=... REVIEW_ACCOUNT_PASSWORD=... pnpm --filter @sakini/web review:account
//
// 作るもの:
//   審査用アカウント（女性。年齢確認済み。メッセージまで使える）と、架空のお相手（男性。写真はイラスト）
//   2人の AIどうしの会話・相性の判定・AIマッチング（双方いいね済み）・本マッチング・メッセージ
// 2人は review_accounts に載り、日次バッチと公開後に追う指標から外れる（実在の利用者とは組まない）。
// メールの通知は2人とも止める。審査用でない利用者のメールアドレスを渡したときは、何も変えずに止まる。
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

const PHOTOS_BUCKET = "photos";
const ILLUSTRATION = new URL("./review-assets/counterpart.jpg", import.meta.url);
const LEGAL_SOURCE = new URL("../../../packages/shared/src/constants/legal.ts", import.meta.url);

function fail(message) {
  console.error(message);
  process.exit(1);
}

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SECRET_KEY;
const reviewerEmail = process.env.REVIEW_ACCOUNT_EMAIL?.trim().toLowerCase();
const password = process.env.REVIEW_ACCOUNT_PASSWORD;
if (!url || !key) {
  fail("NEXT_PUBLIC_SUPABASE_URL と SUPABASE_SECRET_KEY を設定してください（apps/web/.env.local）");
}
if (!reviewerEmail || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(reviewerEmail)) {
  fail("REVIEW_ACCOUNT_EMAIL に審査用アカウントのメールアドレスを設定してください");
}
if (!password || password.length < 12) {
  fail(
    "REVIEW_ACCOUNT_PASSWORD に12文字以上のパスワードを設定してください（Play Console にだけ書く）",
  );
}
// 架空のお相手はログインしない。メールも送らないが、運営のドメインのアドレスにしておく
const counterpartEmail =
  process.env.REVIEW_COUNTERPART_EMAIL?.trim().toLowerCase() ||
  reviewerEmail.replace("@", "+counterpart@");

const termsVersion = /TERMS_VERSION = "([^"]+)"/.exec(readFileSync(LEGAL_SOURCE, "utf8"))?.[1];
if (!termsVersion) fail("利用規約の版（TERMS_VERSION）を読めませんでした");

const admin = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });

/** 失敗したら止める（Supabase の { data, error } を受け取る） */
function must(result, what) {
  if (result.error) throw new Error(`${what}：${result.error.message}`);
  return result.data;
}

async function findUserByEmail(email) {
  for (let page = 1; ; page += 1) {
    const data = must(await admin.auth.admin.listUsers({ page, perPage: 200 }), "利用者の一覧");
    const found = data.users.find((u) => u.email?.toLowerCase() === email);
    if (found) return found;
    if (data.users.length < 200) return null;
  }
}

/** 利用者を用意する。審査用でない既存の利用者なら止める（実在の人のアカウントを書き換えない） */
async function ensureUser(email, role) {
  const existing = await findUserByEmail(email);
  if (existing) {
    const marked = must(
      await admin.from("review_accounts").select("role").eq("user_id", existing.id).maybeSingle(),
      "審査用の印",
    );
    if (!marked) {
      fail(
        `${email} は審査用でない利用者が使っています。別のメールアドレスを指定してください（何も変えていません）`,
      );
    }
    if (marked.role !== role)
      fail(`${email} は審査用の別の役割（${marked.role}）で登録されています`);
    must(
      await admin.auth.admin.updateUserById(existing.id, {
        email_confirm: true,
        ban_duration: "none",
      }),
      `${email} の更新`,
    );
    return existing.id;
  }
  const created = must(
    await admin.auth.admin.createUser({
      email,
      email_confirm: true,
    }),
    `${email} の作成`,
  );
  console.log(`作成しました：${email}`);
  return created.user.id;
}

const reviewerId = await ensureUser(reviewerEmail, "reviewer");
const counterpartId = await ensureUser(counterpartEmail, "counterpart");
const ids = [reviewerId, counterpartId];
must(
  await admin.from("review_accounts").upsert([
    { user_id: reviewerId, role: "reviewer" },
    { user_id: counterpartId, role: "counterpart" },
  ]),
  "審査用の印",
);
// パスワードを持てるのは、審査用の印が付いた利用者だけ（DB のトリガー。設計判断 238）。印を付けてから設定する
must(await admin.auth.admin.updateUserById(reviewerId, { password }), "パスワードの設定");

// --- 前回の審査で増えたものを消す --------------------------------------------------------
// 会話を消すと、判定・提案・本マッチング・メッセージも消える（外部キーの on delete cascade）
const idList = `(${ids.join(",")})`;
must(
  await admin.from("agent_sessions").delete().or(`user_a.in.${idList},user_b.in.${idList}`),
  "会話",
);
must(
  await admin.from("blocks").delete().or(`blocker_id.in.${idList},blocked_id.in.${idList}`),
  "ブロック",
);
must(
  await admin.from("reports").delete().or(`reporter_id.in.${idList},reported_id.in.${idList}`),
  "通報",
);
must(await admin.from("ai_content_reports").delete().in("reporter_id", ids), "AI の内容の報告");
must(await admin.from("questionnaire_answers").delete().in("user_id", ids), "質問票の回答");
for (const id of ids) {
  const objects = must(await admin.storage.from(PHOTOS_BUCKET).list(id), "写真の一覧");
  if (objects.length > 0) {
    must(
      await admin.storage.from(PHOTOS_BUCKET).remove(objects.map((o) => `${id}/${o.name}`)),
      "写真の削除",
    );
  }
}
must(await admin.from("photos").delete().in("user_id", ids), "写真");

// --- プロフィールとあなたのAI ---------------------------------------------------------------
const now = new Date();
const iso = (minutesAgo = 0) => new Date(now.getTime() - minutesAgo * 60_000).toISOString();
const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Tokyo" }).format(now);
const completed = {
  prefecture: "13",
  status: "active",
  consented_at: iso(),
  terms_version: termsVersion,
  questionnaire_completed_at: iso(),
  age_verified_at: iso(),
  email_notifications: false,
};
must(
  await admin
    .from("profiles")
    .update({
      ...completed,
      display_name: "かえで（審査用）",
      gender: "female",
      seeking_gender: "male",
      birth_date: "1995-06-15",
    })
    .eq("user_id", reviewerId),
  "審査用アカウントのプロフィール",
);
must(
  await admin
    .from("profiles")
    .update({
      ...completed,
      display_name: "はると（審査用）",
      gender: "male",
      seeking_gender: "female",
      birth_date: "1992-09-20",
    })
    .eq("user_id", counterpartId),
  "架空のお相手のプロフィール",
);

function persona(userId, gender, text, interests) {
  const seeking = gender === "female" ? "male" : "female";
  return admin.rpc("create_persona_version", {
    p_user_id: userId,
    p_persona_text: text,
    p_hard_constraints: {
      gender,
      seeking_gender: seeking,
      age_range: { min: 25, max: 45 },
      prefectures: ["13", "14"],
      smoking: "never",
      partner_smoking: "any",
      wants_children: "undecided",
      children_dealbreaker: false,
    },
    p_style: {
      tone: "polite",
      message_length: "medium",
      emoji: "none",
      humor: "medium",
      interests,
      values: {
        life_priorities: ["family", "hobbies"],
        marriage_intent: "within_3_years",
        contact_frequency: "few_days",
        weekend_style: "both",
      },
    },
    p_generator_name: "review",
    p_generator_version: "1",
  });
}
const reviewerPersona = must(
  await persona(
    reviewerId,
    "female",
    "かえでさんの代わりに話すAIです。都内で働いていて、休日はカフェで本を読んだり、近場の山を歩いたりしています。落ち着いて話せる関係を大切にしたいと考えています。",
    ["outdoor", "gourmet", "reading"],
  ),
  "審査用アカウントのあなたのAI",
);
const counterpartPersona = must(
  await persona(
    counterpartId,
    "male",
    "はるとさんの代わりに話すAIです。都内で会社員をしていて、月に一度は近場の山に出かけます。家でコーヒーを淹れるのが好きで、休日はおいしいお店を探すこともあります。（この方は、アプリの審査のために運営が作った架空の人物です）",
    ["outdoor", "gourmet", "travel"],
  ),
  "架空のお相手のあなたのAI",
);

// 架空のお相手の写真（人物ではないイラスト）。運営の確認は済ませた状態にする
const photoPath = `${counterpartId}/review-illustration.jpg`;
must(
  await admin.storage
    .from(PHOTOS_BUCKET)
    .upload(photoPath, readFileSync(ILLUSTRATION), { contentType: "image/jpeg", upsert: true }),
  "架空のお相手の写真",
);
must(
  await admin.from("photos").insert({
    user_id: counterpartId,
    storage_path: photoPath,
    review_status: "approved",
    reviewed_at: iso(),
  }),
  "架空のお相手の写真",
);

// --- AIどうしの会話・判定・AIマッチング・本マッチング・メッセージ --------------------------
const session = must(
  await admin
    .from("agent_sessions")
    .insert({
      user_a: reviewerId,
      user_b: counterpartId,
      persona_a_id: reviewerPersona.id,
      persona_b_id: counterpartPersona.id,
      engine_name: "review",
      engine_version: "1",
      status: "done",
      run_date: today,
      started_at: iso(24 * 60),
      finished_at: iso(24 * 60 - 2),
    })
    .select("id")
    .single(),
  "AIどうしの会話",
);
const conversation = [
  "はじめまして。かえでの代わりにお話しします。休日はカフェで本を読んだり、近場の山を歩いたりしています。",
  "はじめまして、はるとの代わりにお話しします。山歩き、いいですね。はるとも月に一度は近場の山に出かけています。",
  "うれしいです。かえでは、登ったあとに麓でおそばを食べるのが楽しみなんです。",
  "わかります。はるとは、帰りにおいしいコーヒーのお店を探すのが楽しみだそうです。",
  "コーヒーがお好きなんですね。かえでは浅煎りが好みで、休日に豆を買いに行くこともあります。",
  "はるとは家でハンドドリップをしています。おすすめの豆を教えてもらえたら、きっと喜ぶと思います。",
  "ぜひ。お仕事が忙しい時期は、どんなふうに過ごしていますか？",
  "平日は仕事に集中して、週末にしっかり休むようにしています。連絡はこまめに取り合いたいタイプです。",
  "かえでも同じです。数日に一度でもやり取りできると安心するそうです。",
  "考え方が近そうで、うれしいです。今日はありがとうございました。",
];
must(
  await admin.from("agent_messages").insert(
    conversation.map((content, turn) => ({
      session_id: session.id,
      turn,
      speaker: turn % 2 === 0 ? "a" : "b",
      content,
    })),
  ),
  "AIどうしの会話の発言",
);
must(
  await admin.from("agent_judgments").insert([
    {
      session_id: session.id,
      side: "a",
      decision: "ok",
      score: 0.84,
      reasons: ["休日の過ごし方（山歩きとカフェめぐり）が近い", "連絡の頻度の考え方が合っている"],
    },
    {
      session_id: session.id,
      side: "b",
      decision: "ok",
      score: 0.81,
      reasons: ["コーヒーと山歩きの話で盛り上がった", "仕事と休みのメリハリの付け方が似ている"],
    },
  ]),
  "相性の判定",
);
const expiresAt = new Date(now.getTime() + 7 * 24 * 60 * 60_000).toISOString();
must(
  await admin.from("proposals").insert([
    {
      session_id: session.id,
      user_id: reviewerId,
      counterpart_id: counterpartId,
      status: "accepted",
      likeness_rating: 4,
      // 相性の目安（2人の判定の点数 0.84 と 0.81 の平均。設計判断 90）
      compatibility: 0.825,
      expires_at: expiresAt,
      responded_at: iso(200),
    },
    {
      session_id: session.id,
      user_id: counterpartId,
      counterpart_id: reviewerId,
      status: "accepted",
      likeness_rating: 4,
      compatibility: 0.825,
      expires_at: expiresAt,
      responded_at: iso(190),
    },
  ]),
  "AIマッチング",
);
const match = must(
  await admin
    .from("matches")
    .insert({
      user_a: reviewerId,
      user_b: counterpartId,
      session_id: session.id,
      status: "active",
      // 審査用アカウントは、最後の2通をまだ読んでいない（未読の数が出る）
      a_last_read_at: iso(140),
      b_last_read_at: iso(),
    })
    .select("id")
    .single(),
  "本マッチング",
);
const chat = [
  [
    counterpartId,
    180,
    "はじめまして、はるとです。AIどうしの会話を読んで、山歩きとコーヒーの話が気になりました。",
  ],
  [reviewerId, 150, "はじめまして、かえでです。山のあとに食べるおそば、ほんとうに好きなんです。"],
  [counterpartId, 120, "いいですね！次に行くときのために、おすすめのお店を教えてください。"],
  [counterpartId, 30, "ちなみに、浅煎りの豆はどこで買うことが多いですか？"],
];
must(
  await admin.from("messages").insert(
    chat.map(([sender, minutesAgo, body]) => ({
      match_id: match.id,
      sender_id: sender,
      body,
      created_at: iso(minutesAgo),
    })),
  ),
  "メッセージ",
);

console.log("審査用アカウントを用意しました（日次バッチと公開後に追う指標からは外れています）");
console.log(`  審査用アカウント：${reviewerEmail}（${reviewerId}）`);
console.log(`  架空のお相手　　：${counterpartEmail}（${counterpartId}）`);
console.log(
  "パスワードは表示しません。Play Console の「アプリのアクセス権」に、手順とあわせて書いてください。",
);
