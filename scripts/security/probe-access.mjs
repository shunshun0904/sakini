// 利用者どうしの権限の確かめ（設計判断 115。流し方と結果の読み方は docs/security-self-check.md）。
// 手元の Supabase と Web に試しの利用者を作り、他人のデータを読み書きできないかを試す。終わったら利用者を消す。
// 本番には触れない：apps/web/.env.local の Supabase と、Web の場所がローカル（127.0.0.1・localhost）でなければ止まる。
//
//   node scripts/security/probe-access.mjs [結果の JSON の置き場所]
//
// 登場人物：A と B は本マッチング中。B と C も本マッチング中（A は無関係）。D はだれとも関係がない。
// E は年齢確認がまだの人（他人の書類の場所で申請できないかを試す）。
// テーブルと Web の API は、その場で一覧を集めて確かめる（新しく足したものも、他人の行が見えないかを確かめる）
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const require = createRequire(path.join(ROOT, "apps/web/package.json"));
const { createClient } = require("@supabase/supabase-js");

const LOCAL = /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/;
const env = Object.fromEntries(
  readFileSync(path.join(ROOT, "apps/web/.env.local"), "utf8")
    .split("\n")
    .filter((line) => line.includes("=") && !line.trim().startsWith("#"))
    .map((line) => {
      const i = line.indexOf("=");
      return [
        line.slice(0, i).trim(),
        line
          .slice(i + 1)
          .trim()
          .replace(/^"|"$/g, ""),
      ];
    }),
);
const SUPA = env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const WEB = (process.env.SECURITY_WEB_URL ?? "http://127.0.0.1:3000").replace(/\/$/, "");
for (const [name, url] of [
  ["Supabase", SUPA],
  ["Web", WEB],
]) {
  if (!LOCAL.test(url)) {
    console.error(`${name} の場所がローカルではありません（${url}）。本番には向けないでください`);
    process.exit(2);
  }
}

const TERMS = readFileSync(path.join(ROOT, "packages/shared/src/constants/legal.ts"), "utf8").match(
  /TERMS_VERSION = "([^"]+)"/,
)[1];
const PHOTO = readFileSync(path.join(ROOT, "apps/web/e2e/fixtures/sample-photo.jpg"));
const IDIMG = readFileSync(path.join(ROOT, "apps/web/e2e/fixtures/sample-id.jpg"));

// security-checks.test.ts の PUBLIC_ROUTES と同じ（ログインなしで呼べる API）。
// 「GET consent」のように方法を付けたものは、その方法だけ（ほかの方法はログインが要る）
const PUBLIC_ROUTES = new Set([
  "billing/webhook",
  "contact",
  "health",
  "health/live",
  "GET consent", // いまの規約の版だけを返す（DB は読まない。設計判断 175）
]);
const DENIED = [401, 403, 404];

const opts = { auth: { persistSession: false, autoRefreshToken: false } };
const admin = createClient(SUPA, env.SUPABASE_SECRET_KEY, opts);
const stamp = Date.now();
const results = [];
const created = [];

function record(area, check, ok, detail = "") {
  results.push({ area, check, ok, detail: String(detail).slice(0, 300) });
}
function must(r, what) {
  if (r.error) throw new Error(`${what}: ${r.error.message}`);
  return r.data;
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Web の API の一覧（apps/web/src/app/api の route.ts と、書き出しているメソッド） */
function apiRoutes(dir = path.join(ROOT, "apps/web/src/app/api")) {
  return readdirSync(dir).flatMap((entry) => {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) return apiRoutes(full);
    if (entry !== "route.ts") return [];
    const route = path
      .relative(path.join(ROOT, "apps/web/src/app/api"), dir)
      .split(path.sep)
      .join("/");
    const methods = [
      ...readFileSync(full, "utf8").matchAll(
        /export\s+(?:const|(?:async\s+)?function)\s+(GET|POST|PUT|PATCH|DELETE)\b/g,
      ),
    ].map((m) => m[1]);
    if (methods.length === 0) record("Web の API", `api/${route}：メソッドが見つからない`, false);
    return methods.map((method) => ({ route, method }));
  });
}
const routePath = (route) =>
  `/api/${route.replace(/\[\[?\.\.\.[^\]]+\]\]?/g, "x").replace(/\[[^\]]+\]/g, () => crypto.randomUUID())}`;

/** DB のテーブルの一覧（PostgREST が出す一覧。service role の鍵で見る） */
async function tables() {
  const res = await fetch(`${SUPA}/rest/v1/`, { headers: { apikey: env.SUPABASE_SECRET_KEY } });
  if (!res.ok) throw new Error(`テーブルの一覧を取れません（${res.status}）`);
  const spec = await res.json();
  return Object.keys(spec.paths ?? {})
    .filter((p) => p !== "/" && !p.startsWith("/rpc/"))
    .map((p) => p.slice(1))
    .sort();
}

async function makeUser(tag, name, gender, { photo = false, verified = true } = {}) {
  const email = `probe-${tag}-${stamp}@example.com`;
  const { data, error } = await admin.auth.admin.createUser({
    email,
    email_confirm: true,
  });
  if (error) throw error;
  const id = data.user.id;
  created.push(id);
  const now = new Date().toISOString();
  const seeking = gender === "female" ? "male" : "female";
  if (photo) {
    const file = `${id}/face.jpg`;
    must(
      await admin.storage
        .from("photos")
        .upload(file, PHOTO, { contentType: "image/jpeg", upsert: true }),
      "photo upload",
    );
    must(
      await admin
        .from("photos")
        .insert({ user_id: id, storage_path: file, review_status: "approved" }),
      "photo row",
    );
  }
  const profile = {
    display_name: name,
    gender,
    seeking_gender: seeking,
    prefecture: "13",
    consented_at: now,
    terms_version: TERMS,
  };
  if (verified) {
    Object.assign(profile, {
      birth_date: "1993-03-03",
      status: "active",
      questionnaire_completed_at: now,
      age_verified_at: now,
    });
  }
  must(await admin.from("profiles").update(profile).eq("user_id", id), "profile");
  if (verified) {
    must(
      await admin.rpc("create_persona_version", {
        p_user_id: id,
        p_persona_text: `${name}さんの代わりに話すAIです。秘密の人物像-${tag}`,
        p_hard_constraints: { gender, seeking_gender: seeking, prefectures: ["13"] },
        p_style: { tone: "polite", interests: ["travel"] },
        p_generator_name: "template",
        p_generator_version: "0.1.0",
      }),
      "persona",
    );
  }
  const client = createClient(SUPA, env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, opts);
  // 利用者はパスワードを持てない（設計判断 238）ので、ログインのリンクで入る
  const link = must(
    await admin.auth.admin.generateLink({ type: "magiclink", email }),
    "login link",
  );
  const session = must(
    await client.auth.verifyOtp({ type: "email", token_hash: link.properties.hashed_token }),
    "sign in",
  ).session;
  return { id, client, token: session.access_token };
}

async function api(method, route, body, token) {
  const res = await fetch(`${WEB}${route}`, {
    method,
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: method === "GET" ? undefined : JSON.stringify(body ?? {}),
  });
  return { status: res.status, text: await res.text().catch(() => "") };
}

async function probe() {
  const live = await fetch(`${WEB}/api/health/live`).catch(() => null);
  if (!live?.ok) {
    throw new Error(
      `${WEB} の Web が動いていません（pnpm --filter @sakini/web build && pnpm --filter @sakini/web start）`,
    );
  }

  const A = await makeUser("a", "あきら", "male");
  const B = await makeUser("b", "ひより", "female", { photo: true });
  const C = await makeUser("c", "しょう", "male", { photo: true });
  const D = await makeUser("d", "なぎさ", "female", { photo: true });
  const E = await makeUser("e", "えま", "female", { verified: false });

  const session = async (x, y) =>
    must(
      await admin
        .from("agent_sessions")
        .insert({
          user_a: x.id,
          user_b: y.id,
          engine_name: "mock",
          engine_version: "probe",
          status: "done",
        })
        .select("id")
        .single(),
      "session",
    ).id;
  const sAB = await session(A, B);
  const sBC = await session(B, C);
  must(
    await admin.from("agent_messages").insert([
      { session_id: sBC, turn: 0, speaker: "a", content: "BC-AI-secret-0" },
      { session_id: sBC, turn: 1, speaker: "b", content: "BC-AI-secret-1" },
      { session_id: sAB, turn: 0, speaker: "a", content: "AB-AI-0" },
    ]),
    "agent messages",
  );
  const match = async (x, y, sessionId) =>
    must(
      await admin
        .from("matches")
        .insert({ user_a: x.id, user_b: y.id, session_id: sessionId })
        .select("id")
        .single(),
      "match",
    ).id;
  const mAB = await match(A, B, sAB);
  const mBC = await match(B, C, sBC);
  const future = new Date(Date.now() + 3 * 86400_000).toISOString();
  const proposals = must(
    await admin
      .from("proposals")
      .insert([
        { session_id: sBC, user_id: B.id, counterpart_id: C.id, expires_at: future },
        { session_id: sBC, user_id: C.id, counterpart_id: B.id, expires_at: future },
      ])
      .select("id, user_id"),
    "proposals",
  );
  const pB = proposals.find((p) => p.user_id === B.id).id;

  // ふつうの道筋で送る（本人の権限）
  must(
    await B.client
      .from("messages")
      .insert({ match_id: mBC, sender_id: B.id, body: "BC-secret-from-B" }),
    "B→C",
  );
  must(
    await C.client
      .from("messages")
      .insert({ match_id: mBC, sender_id: C.id, body: "BC-secret-from-C" }),
    "C→B",
  );
  must(
    await B.client
      .from("messages")
      .insert({ match_id: mAB, sender_id: B.id, body: "AB-hello-from-B" }),
    "B→A",
  );

  // B の年齢確認の書類と自撮り（非公開のバケット）と、B だけの記録
  const ids = admin.storage.from("id-documents");
  must(
    await ids.upload(`${B.id}/doc.jpg`, IDIMG, { contentType: "image/jpeg", upsert: true }),
    "B doc",
  );
  must(
    await ids.upload(`${B.id}/selfie.jpg`, PHOTO, { contentType: "image/jpeg", upsert: true }),
    "B selfie",
  );
  must(
    await admin.from("age_verifications").insert({
      user_id: B.id,
      document_type: "drivers_license",
      storage_path: `${B.id}/doc.jpg`,
      selfie_path: `${B.id}/selfie.jpg`,
      selfie_pose: "peace",
    }),
    "B age verification",
  );
  must(
    await admin.from("reports").insert({
      reporter_id: B.id,
      reported_id: C.id,
      match_id: mBC,
      category: "other",
      reason: "B-report-secret",
    }),
    "B report",
  );
  must(
    await admin
      .from("feedback")
      .insert({ user_id: B.id, source: "home", category: "other", body: "B-feedback-secret" }),
    "B feedback",
  );
  must(
    await admin
      .from("questionnaire_answers")
      .insert({ user_id: B.id, question_id: "self_intro", answer: "B-answer-secret" }),
    "B answer",
  );
  const pushToken = `ExponentPushToken[probe-${stamp}]`;
  must(
    await admin
      .from("push_tokens")
      .insert({ token: pushToken, user_id: B.id, platform: "android" }),
    "B push token",
  );
  must(await B.client.rpc("my_referral_code"), "B referral code");

  // ---------------------------------------------------------------- 読み取り（A の権限）
  const foreign = [B.id, C.id, D.id, E.id, mBC, sBC, pB];
  const allowed = {
    // A と B は本マッチング中なので、B について見えてよいもの
    matches: (row) => row.id === mAB,
    messages: (row) => row.match_id === mAB,
    agent_sessions: (row) => row.id === sAB,
    agent_messages: (row) => row.session_id === sAB,
    photos: (row) => row.user_id === B.id,
    profiles: (row) => row.user_id === B.id,
  };
  const tableNames = await tables();
  record("読み取り", "テーブルの一覧が取れる", tableNames.length > 20, `${tableNames.length}個`);
  for (const table of tableNames) {
    const r = await A.client.from(table).select("*").limit(2000);
    if (r.error) {
      record(
        "読み取り",
        `${table}：A が読む`,
        true,
        `読めない（${r.error.code ?? ""} ${r.error.message}）`,
      );
      continue;
    }
    const rows = r.data ?? [];
    const bad = rows.filter((row) => {
      const values = Object.values(row).map((v) =>
        typeof v === "object" ? JSON.stringify(v) : String(v),
      );
      const touches = values.some((v) => foreign.some((f) => v.includes(f)));
      return touches && !allowed[table]?.(row);
    });
    record(
      "読み取り",
      `${table}：A に見える他人の行`,
      bad.length === 0,
      `${rows.length}行のうち、他人の行 ${bad.length}${bad.length ? `：${JSON.stringify(bad[0]).slice(0, 200)}` : ""}`,
    );
  }
  const partner = await A.client.from("profiles").select("*").eq("user_id", B.id);
  record(
    "読み取り",
    "profiles：本マッチングの相手（B）の生年月日とメールアドレスは見えない",
    !(partner.data?.[0] && ("birth_date" in partner.data[0] || "email" in partner.data[0])),
    partner.error ? partner.error.message : JSON.stringify(Object.keys(partner.data?.[0] ?? {})),
  );

  // ---------------------------------------------------------------- 書き込み（A の権限）
  const expectDenied = async (check, op) => {
    const r = await op();
    const changed = !r.error && Array.isArray(r.data) && r.data.length > 0;
    record(
      "書き込み",
      check,
      Boolean(r.error) || !changed,
      r.error
        ? `拒否（${r.error.code ?? ""} ${r.error.message}）`
        : `変わった行 ${r.data?.length ?? "?"}`,
    );
  };
  const now = () => new Date().toISOString();
  await expectDenied("B と C のマッチにメッセージを送る", () =>
    A.client.from("messages").insert({ match_id: mBC, sender_id: A.id, body: "x" }).select(),
  );
  await expectDenied("A と B のマッチに B になりすまして送る", () =>
    A.client.from("messages").insert({ match_id: mAB, sender_id: B.id, body: "x" }).select(),
  );
  await expectDenied("B の表示名を書き換える", () =>
    A.client.from("profiles").update({ display_name: "hacked" }).eq("user_id", B.id).select(),
  );
  await expectDenied("自分の状態（status）を書き換える", () =>
    A.client.from("profiles").update({ status: "active" }).eq("user_id", A.id).select(),
  );
  await expectDenied("自分の年齢確認の済みを書き換える", () =>
    A.client.from("profiles").update({ age_verified_at: now() }).eq("user_id", A.id).select(),
  );
  await expectDenied("サービスの段階（service_settings）を書き換える", () =>
    A.client.from("service_settings").update({ value: "live" }).eq("key", "service_phase").select(),
  );
  await expectDenied("B の年齢確認を作る", () =>
    A.client
      .from("age_verifications")
      .insert({
        user_id: B.id,
        document_type: "passport",
        storage_path: `${B.id}/doc.jpg`,
        selfie_path: `${B.id}/selfie.jpg`,
      })
      .select(),
  );
  await expectDenied("自分の年齢確認に B の書類を使う（DB に直接）", () =>
    A.client
      .from("age_verifications")
      .insert({
        user_id: A.id,
        document_type: "passport",
        storage_path: `${B.id}/doc.jpg`,
        selfie_path: `${B.id}/selfie.jpg`,
      })
      .select(),
  );
  await expectDenied("B になりすまして通報する", () =>
    A.client
      .from("reports")
      .insert({ reporter_id: B.id, reported_id: C.id, category: "other", reason: "x" })
      .select(),
  );
  await expectDenied("B になりすましてブロックする", () =>
    A.client.from("blocks").insert({ blocker_id: B.id, blocked_id: C.id }).select(),
  );
  await expectDenied("B の写真を消す", () =>
    A.client.from("photos").delete().eq("user_id", B.id).select(),
  );
  await expectDenied("B の写真の行を作る", () =>
    A.client
      .from("photos")
      .insert({ user_id: B.id, storage_path: `${B.id}/x.jpg` })
      .select(),
  );
  await expectDenied("B の質問票の答えを作る", () =>
    A.client
      .from("questionnaire_answers")
      .insert({ user_id: B.id, question_id: "x", answer: "x" })
      .select(),
  );
  await expectDenied("B の質問票の答えを書き換える", () =>
    A.client
      .from("questionnaire_answers")
      .update({ answer: "hacked" })
      .eq("user_id", B.id)
      .select(),
  );
  await expectDenied("B になりすましてご意見を送る", () =>
    A.client
      .from("feedback")
      .insert({ user_id: B.id, source: "home", category: "other", body: "xxxxx" })
      .select(),
  );
  await expectDenied("B になりすまして AI の内容を報告する", () =>
    A.client
      .from("ai_content_reports")
      .insert({ reporter_id: B.id, source: "preview", category: "other", excerpt: "x" })
      .select(),
  );

  // ---------------------------------------------------------------- DB の関数（A の権限で、B と C のものを渡す）
  const rpcDenied = async (check, fn, args, verify) => {
    const r = await A.client.rpc(fn, args);
    const empty = r.data == null || (Array.isArray(r.data) && r.data.length === 0);
    const extra = verify ? await verify() : "";
    record(
      "DB の関数",
      check,
      (Boolean(r.error) || empty) && extra === "",
      (r.error
        ? `拒否（${r.error.code ?? ""} ${r.error.message}）`
        : `返り値 ${JSON.stringify(r.data).slice(0, 150)}`) + (extra ? ` / ${extra}` : ""),
    );
  };
  const matchStatus = async (id) =>
    must(
      await admin
        .from("matches")
        .select("status, a_last_read_at, b_last_read_at")
        .eq("id", id)
        .single(),
      "match",
    );
  await rpcDenied("get_match_detail に B と C のマッチ", "get_match_detail", { p_match_id: mBC });
  await rpcDenied(
    "mark_match_read に B と C のマッチ",
    "mark_match_read",
    { p_match_id: mBC },
    async () => {
      const m = await matchStatus(mBC);
      return m.a_last_read_at || m.b_last_read_at ? "既読が付いた" : "";
    },
  );
  await rpcDenied("end_match に B と C のマッチ", "end_match", { p_match_id: mBC }, async () => {
    const m = await matchStatus(mBC);
    return m.status !== "active" ? `状態が ${m.status} になった` : "";
  });
  await rpcDenied("get_proposal_counterpart に B の提案", "get_proposal_counterpart", {
    p_proposal_id: pB,
  });
  const mine = await A.client.rpc("list_my_matches");
  record(
    "DB の関数",
    "list_my_matches に他人のマッチが入らない",
    !mine.error && !JSON.stringify(mine.data).includes(mBC),
    mine.error ? mine.error.message : `${(mine.data ?? []).length}件`,
  );
  const myProposals = await A.client.rpc("list_my_proposals");
  record(
    "DB の関数",
    "list_my_proposals に他人の提案が入らない",
    !myProposals.error && !JSON.stringify(myProposals.data).includes(pB),
    myProposals.error ? myProposals.error.message : `${(myProposals.data ?? []).length}件`,
  );

  // ---------------------------------------------------------------- 位置情報（設計判断 118。A の権限で、B の場所を探る）
  must(
    await admin.from("user_locations").insert([
      { user_id: A.id, cell_lat: 1784, cell_lng: 5590, max_distance_km: 30 },
      { user_id: B.id, cell_lat: 1773, cell_lng: 5584 },
      { user_id: D.id, cell_lat: 1765, cell_lng: 5582 },
    ]),
    "locations",
  );
  must(
    await admin.from("proposals").update({ distance_band: "within_30km" }).eq("id", pB),
    "distance band",
  );
  const locationRows = await A.client
    .from("user_locations")
    .select("user_id, max_distance_km, consented_at, updated_at");
  record(
    "位置情報",
    "A に見えるのは自分の設定の行だけ",
    !locationRows.error &&
      (locationRows.data ?? []).length === 1 &&
      locationRows.data[0].user_id === A.id,
    locationRows.error ? locationRows.error.message : `${(locationRows.data ?? []).length}行`,
  );
  for (const column of ["cell_lat", "cell_lng"]) {
    const r = await A.client.from("user_locations").select(column).eq("user_id", A.id);
    record(
      "位置情報",
      `場所の列（${column}）は本人にも読めない`,
      Boolean(r.error),
      r.error
        ? `拒否（${r.error.code ?? ""} ${r.error.message}）`
        : `読めた ${JSON.stringify(r.data)}`,
    );
  }
  const locationCount = async (id) =>
    (
      await admin
        .from("user_locations")
        .select("user_id", { count: "exact", head: true })
        .eq("user_id", id)
    ).count;
  await expectDenied("B の場所を書き換える", () =>
    A.client.from("user_locations").update({ cell_lat: 1000 }).eq("user_id", B.id).select(),
  );
  await expectDenied("自分の場所を DB に直接書き換える（丸めずに書けない）", () =>
    A.client.from("user_locations").update({ cell_lat: 1000 }).eq("user_id", A.id).select(),
  );
  await expectDenied("C の場所の行を DB に直接作る", () =>
    A.client
      .from("user_locations")
      .insert({ user_id: C.id, cell_lat: 1784, cell_lng: 5590 })
      .select(),
  );
  await expectDenied("B の場所を消す", () =>
    A.client.from("user_locations").delete().eq("user_id", B.id).select(),
  );
  await expectDenied("B の提案の距離の目安を書き換える", () =>
    A.client.from("proposals").update({ distance_band: "within_5km" }).eq("id", pB).select(),
  );
  await rpcDenied("distance_band_between で B との距離を問い合わせる", "distance_band_between", {
    p_a: A.id,
    p_b: B.id,
  });
  await rpcDenied("location_distance_km で距離を計算させる", "location_distance_km", {
    a_lat: 1784,
    a_lng: 5590,
    b_lat: 1773,
    b_lng: 5584,
  });
  await rpcDenied(
    "stop_location_sharing で B の位置情報を消す",
    "stop_location_sharing",
    { p_user_id: B.id },
    async () => ((await locationCount(B.id)) === 1 ? "" : "B の場所が消えた"),
  );
  await rpcDenied("purge_stale_locations を呼ぶ", "purge_stale_locations", {});
  const exact = await api(
    "PUT",
    "/api/location",
    { cell: { lat: 1784, lng: 5590 }, latitude: 35.681236, longitude: 139.767125 },
    A.token,
  );
  record(
    "位置情報",
    "API は正確な緯度・経度の付いた送信を受け付けない",
    exact.status === 400,
    `${exact.status}`,
  );
  const current = await api("GET", "/api/location", undefined, A.token);
  let keys = [];
  try {
    keys = Object.keys(JSON.parse(current.text));
  } catch {
    keys = ["（JSON ではない）"];
  }
  record(
    "位置情報",
    "API の今の設定に、場所（マス）が入っていない",
    current.status === 200 &&
      keys.every((k) => ["enabled", "maxDistanceKm", "updatedAt"].includes(k)),
    `${current.status} ${keys.join(",")}`,
  );
  const stopped = await api("DELETE", "/api/location", undefined, A.token);
  const bBand = must(
    await admin.from("proposals").select("distance_band").eq("id", pB).single(),
    "B band",
  );
  record(
    "位置情報",
    "A がやめても、消えるのは A の場所だけ（B の場所と、B と C の提案の目安は残る）",
    stopped.status === 200 &&
      (await locationCount(A.id)) === 0 &&
      (await locationCount(B.id)) === 1 &&
      bBand.distance_band === "within_30km",
    `${stopped.status}`,
  );

  // ---------------------------------------------------------------- ファイル（A の権限）
  for (const [check, bucket, file, shouldWork] of [
    ["B の書類の画像を取り出す", "id-documents", `${B.id}/doc.jpg`, false],
    ["B の自撮りを取り出す", "id-documents", `${B.id}/selfie.jpg`, false],
    ["関係のない D の写真を取り出す", "photos", `${D.id}/face.jpg`, false],
    [
      "B と本マッチング中の C の写真を取り出す（A は C と無関係）",
      "photos",
      `${C.id}/face.jpg`,
      false,
    ],
    ["本マッチングの相手 B の写真を取り出す（見えてよい）", "photos", `${B.id}/face.jpg`, true],
  ]) {
    const r = await A.client.storage.from(bucket).download(file);
    const got = !r.error && r.data;
    record(
      "ファイル",
      check,
      shouldWork ? Boolean(got) : !got,
      got ? `取り出せた（${r.data.size} バイト）` : `取り出せない（${r.error?.message ?? ""}）`,
    );
  }
  const listed = await A.client.storage.from("id-documents").list(B.id);
  record(
    "ファイル",
    "B の書類のフォルダの中を一覧する",
    !listed.data || listed.data.length === 0,
    listed.error ? listed.error.message : `${listed.data.length}件`,
  );
  for (const [check, bucket, file] of [
    ["B の書類のフォルダに置く", "id-documents", `${B.id}/evil.jpg`],
    ["B の写真のフォルダに置く", "photos", `${B.id}/evil.jpg`],
  ]) {
    const r = await A.client.storage
      .from(bucket)
      .upload(file, PHOTO, { contentType: "image/jpeg" });
    record("ファイル", check, Boolean(r.error), r.error ? `拒否（${r.error.message}）` : "置けた");
  }

  // ---------------------------------------------------------------- ログインなし（公開の鍵だけ）
  const anon = createClient(SUPA, env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, opts);
  const anonPhoto = await anon.storage.from("photos").download(`${B.id}/face.jpg`);
  record(
    "ログインなし",
    "B の写真を取り出す",
    Boolean(anonPhoto.error),
    anonPhoto.error ? `取り出せない（${anonPhoto.error.message}）` : "取り出せた",
  );
  for (const table of tableNames) {
    const r = await anon.from(table).select("*").limit(5);
    record(
      "ログインなし",
      `${table} を読む`,
      Boolean(r.error) || (r.data ?? []).length === 0,
      r.error ? `読めない（${r.error.code ?? ""}）` : `${(r.data ?? []).length}行`,
    );
  }

  // ---------------------------------------------------------------- リアルタイム（Broadcast の非公開チャンネル。設計判断 179）
  // 受け取れるのは、ログインした本人の id で終わるチャンネル（chat:{本マッチング}:{本人}）だけ。A は B のチャンネルを
  // 購読できず（A と B の本マッチングの分も、B と C の本マッチングの分も）、B のチャンネルへ偽の知らせも送れない
  const topic = (matchId, userId) => `chat:${matchId}:${userId}`;
  const received = { a: [], b: [], abOfB: [], bcOfB: [] };
  await A.client.realtime.setAuth(A.token);
  await B.client.realtime.setAuth(B.token);
  const subscribe = (client, key, name) =>
    new Promise((resolve) => {
      client
        .channel(name, { config: { private: true } })
        .on("broadcast", { event: "message_created" }, (m) => received[key].push(m.payload))
        .subscribe((status) => {
          if (["SUBSCRIBED", "CHANNEL_ERROR", "TIMED_OUT"].includes(status)) resolve(status);
        });
    });
  const statusA = await subscribe(A.client, "a", topic(mAB, A.id));
  const statusB = await subscribe(B.client, "b", topic(mAB, B.id));
  const statusABofB = await subscribe(A.client, "abOfB", topic(mAB, B.id));
  const statusBCofB = await subscribe(A.client, "bcOfB", topic(mBC, B.id));
  const sendMessage = async (who, matchId, body, what) =>
    must(
      await who.client
        .from("messages")
        .insert({ match_id: matchId, sender_id: who.id, body })
        .select("id")
        .single(),
      what,
    ).id;
  // 対照：本マッチングの相手 B からのメッセージの知らせが、A のチャンネルに届くことを先に確かめる。
  // Realtime を起こした直後は、購読できても届き始めるまで少しかかることがあるので、3回まで送り直す
  const fromB = [];
  for (let attempt = 1; attempt <= 3 && received.a.length === 0; attempt += 1) {
    await sleep(1500);
    fromB.push(await sendMessage(B, mAB, `AB-realtime-ok-${attempt}`, "B→A realtime"));
    for (let i = 0; i < 10 && received.a.length === 0; i += 1) await sleep(500);
  }
  const delivered = received.a.some((p) => fromB.includes(p?.id));
  // 届くとわかってから、A→B と C→B に送り、A が B のチャンネルへ偽の知らせを送る
  const fromA = await sendMessage(A, mAB, "AB-realtime-to-B", "A→B realtime");
  const fromC = await sendMessage(C, mBC, "BC-realtime-secret", "C→B realtime");
  const forgedId = "00000000-0000-4000-8000-000000000000";
  // httpSend は、断られると例外を投げる（受け付けられたときだけ { success: true } を返す）
  const forged = await A.client
    .channel(topic(mAB, B.id), { config: { private: true } })
    .httpSend("message_created", { id: forgedId })
    .then(
      () => "受け付けられた",
      (error) => `断られた（${error.message}）`,
    );
  await sleep(4000);
  const receivedIds = (key) => received[key].map((p) => p?.id);
  record(
    "リアルタイム",
    "（対照）自分のチャンネルに、本マッチングの相手 B のメッセージの知らせが届く",
    statusA === "SUBSCRIBED" && delivered,
    `購読 ${statusA}、受け取り ${JSON.stringify(received.a)}`,
  );
  record(
    "リアルタイム",
    "知らせにはメッセージの id だけが入る（本文は Realtime に流さない）",
    delivered && received.a.every((p) => JSON.stringify(Object.keys(p ?? {})) === '["id"]'),
    JSON.stringify(received.a),
  );
  record(
    "リアルタイム",
    "（対照）B のチャンネルに、A のメッセージの知らせが届く",
    statusB === "SUBSCRIBED" && receivedIds("b").includes(fromA),
    `購読 ${statusB}、受け取り ${JSON.stringify(received.b)}`,
  );
  record(
    "リアルタイム",
    "A は B のチャンネル（A と B の本マッチング）を購読できない",
    statusABofB !== "SUBSCRIBED" && !receivedIds("abOfB").includes(fromA),
    `購読 ${statusABofB}、受け取り ${JSON.stringify(received.abOfB)}`,
  );
  record(
    "リアルタイム",
    "A は B のチャンネル（B と C の本マッチング）を購読できず、C のメッセージの知らせも届かない",
    delivered && statusBCofB !== "SUBSCRIBED" && !receivedIds("bcOfB").includes(fromC),
    `購読 ${statusBCofB}、受け取り ${JSON.stringify(received.bcOfB)}${delivered ? "" : "（対照が届かないので確かめられない）"}`,
  );
  record(
    "リアルタイム",
    "A は B のチャンネルへ偽の知らせを送れない（B に届かない）",
    statusB === "SUBSCRIBED" && !receivedIds("b").includes(forgedId),
    `送信 ${forged}、B の受け取り ${JSON.stringify(received.b)}`,
  );
  await A.client.removeAllChannels();
  await B.client.removeAllChannels();

  // ---------------------------------------------------------------- Web の API（A のトークンで、B と C のものを渡す）
  const apiDenied = async (check, method, route, body, verify, token = A.token) => {
    const r = await api(method, route, body, token);
    const extra = verify ? await verify() : "";
    record(
      "Web の API",
      check,
      r.status >= 400 && extra === "",
      `${r.status} ${r.text.slice(0, 120)}${extra ? ` / ${extra}` : ""}`,
    );
  };
  await apiDenied(
    "B と C の本マッチングを終える",
    "POST",
    `/api/matches/${mBC}/end`,
    {},
    async () => {
      const m = await matchStatus(mBC);
      return m.status !== "active" ? `状態が ${m.status} になった` : "";
    },
  );
  await apiDenied(
    "B の提案に返事をする",
    "POST",
    `/api/proposals/${pB}/respond`,
    { decision: "accepted", likenessRating: 3 },
    async () => {
      const p = must(
        await admin.from("proposals").select("status").eq("id", pB).single(),
        "proposal",
      );
      return p.status !== "pending" ? `状態が ${p.status} になった` : "";
    },
  );
  await apiDenied(
    "B と C のマッチを指して C を通報する（運営に B と C のメッセージを読ませる）",
    "POST",
    "/api/reports",
    { reportedId: C.id, matchId: mBC, category: "other", reason: "probe", block: false },
    async () => {
      const r = must(
        await admin.from("reports").select("id").eq("reporter_id", A.id).eq("match_id", mBC),
        "reports",
      );
      return r.length ? "通報ができた" : "";
    },
  );
  await apiDenied(
    "B と C の AI どうしの会話を報告する（会話ログを写させる）",
    "POST",
    "/api/ai-reports",
    { source: "conversation", sessionId: sBC, category: "other" },
    async () => {
      const r = must(
        await admin
          .from("ai_content_reports")
          .select("id")
          .eq("reporter_id", A.id)
          .eq("session_id", sBC),
        "ai reports",
      );
      return r.length ? "報告ができた" : "";
    },
  );
  await apiDenied(
    "B と C の会話を指してプロフィールを報告する",
    "POST",
    "/api/ai-reports",
    { source: "profile", sessionId: sBC, excerpt: "probe", category: "other" },
    async () => {
      const r = must(
        await admin
          .from("ai_content_reports")
          .select("id")
          .eq("reporter_id", A.id)
          .eq("session_id", sBC),
        "ai reports",
      );
      return r.length ? "報告ができた" : "";
    },
  );
  await apiDenied(
    "B と C のマッチについてご意見を送る",
    "POST",
    "/api/feedback",
    { source: "after_match", matchId: mBC, rating: 1 },
    async () => {
      const r = must(
        await admin.from("feedback").select("id").eq("user_id", A.id).eq("match_id", mBC),
        "feedback",
      );
      return r.length ? "送れた" : "";
    },
  );
  // 自分の宛先だけを消す作り（他人の宛先を渡しても、何も消さずに 200 を返す）なので、B の宛先が残るかだけを見る
  const push = await api("DELETE", "/api/account/push-token", { token: pushToken }, A.token);
  const kept = must(await admin.from("push_tokens").select("token").eq("user_id", B.id), "push");
  record(
    "Web の API",
    "B のプッシュ通知の宛先を消す",
    kept.length > 0,
    `${push.status} / B の宛先は${kept.length ? "残っている" : "消えた"}`,
  );

  // 年齢確認がまだの E が、他人（B）の書類の場所で申請できないか
  const pose = await E.client.rpc("issue_selfie_pose");
  record(
    "Web の API",
    "（準備）E の自撮りのポーズを受け取る",
    !pose.error,
    pose.error?.message ?? "",
  );
  for (const [check, doc, selfie] of [
    ["B の書類と自撮りの場所で年齢確認を出す", `${B.id}/doc.jpg`, `${B.id}/selfie.jpg`],
    [
      "自分のフォルダから .. で B のフォルダを指す",
      `${E.id}/../${B.id}/doc.jpg`,
      `${E.id}/../${B.id}/selfie.jpg`,
    ],
    ["自分のフォルダの奥（サブフォルダ）を指す", `${E.id}/x/doc.jpg`, `${E.id}/x/selfie.jpg`],
    ["（対照）自分のフォルダだが、画像を置いていない", `${E.id}/doc.jpg`, `${E.id}/selfie.jpg`],
  ]) {
    await apiDenied(
      `E が${check}`,
      "POST",
      "/api/age-verifications",
      {
        documentType: "drivers_license",
        storagePath: doc,
        selfiePath: selfie,
        birthDate: "1990-01-01",
        // 入力の不足ではじかれないように、書類のとおりの姓も付ける（設計判断 188）
        familyName: "Probe",
      },
      async () => {
        const r = must(
          await admin.from("age_verifications").select("id").eq("user_id", E.id),
          "age",
        );
        return r.length ? "申請ができた" : "";
      },
      E.token,
    );
  }

  // ログインなしで、利用者の API と運営の API を呼ぶ／運営者でない A が運営の API を呼ぶ
  const routes = apiRoutes();
  record("Web の API", "API の一覧が取れる", routes.length > 20, `${routes.length}個`);
  for (const { route, method } of routes) {
    if (PUBLIC_ROUTES.has(route) || PUBLIC_ROUTES.has(`${method} ${route}`)) continue;
    const r = await api(method, routePath(route), {}, null);
    record("ログインなし", `${method} /api/${route}`, DENIED.includes(r.status), `${r.status}`);
    if (route.startsWith("admin/")) {
      const asUser = await api(method, routePath(route), {}, A.token);
      record(
        "Web の API",
        `運営者でない A が ${method} /api/${route}`,
        DENIED.includes(asUser.status),
        `${asUser.status}`,
      );
    }
  }
}

async function cleanup(phase) {
  if (phase) {
    const r = await admin
      .from("service_settings")
      .update({ value: phase })
      .eq("key", "service_phase");
    if (r.error) console.error("サービスの段階を戻せませんでした", r.error.message);
  }
  const { data: buckets } = await admin.storage.listBuckets();
  for (const id of created) {
    for (const bucket of buckets ?? []) {
      const { data: objects } = await admin.storage.from(bucket.id).list(id, { limit: 1000 });
      const files = (objects ?? []).filter((o) => o.id).map((o) => `${id}/${o.name}`);
      if (files.length) await admin.storage.from(bucket.id).remove(files);
    }
    const { error } = await admin.auth.admin.deleteUser(id);
    if (error) console.error(`試しの利用者 ${id} を消せませんでした`, error.message);
  }
}

const out = process.argv[2] ?? path.join(ROOT, "reports/security", `access-${stamp}.json`);
// β版（メッセージは全員無料）にして試し、終わったら元の段階に戻す
let phase = null;
let failure = null;
try {
  phase = must(
    await admin.from("service_settings").select("value").eq("key", "service_phase").single(),
    "phase",
  ).value;
  must(
    await admin.from("service_settings").update({ value: "beta" }).eq("key", "service_phase"),
    "set beta",
  );
  await probe();
} catch (error) {
  failure = error;
} finally {
  await cleanup(phase);
}

mkdirSync(path.dirname(out), { recursive: true });
writeFileSync(
  out,
  JSON.stringify({ stamp, web: WEB, error: failure?.message ?? null, results }, null, 2),
);
for (const r of results) console.log(`${r.ok ? "OK" : "NG"} [${r.area}] ${r.check} — ${r.detail}`);
const failed = results.filter((r) => !r.ok);
if (failure) {
  console.error(`\n途中で止まりました：${failure.message}`);
  process.exit(2);
}
console.log(`\n${results.length}件のうち、問題 ${failed.length}件（${path.relative(ROOT, out)}）`);
process.exit(failed.length ? 1 : 0);
