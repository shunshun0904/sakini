// メールアドレスを使えなくなった利用者の、メールアドレスを運営が変える（設計判断 82）。
// ログインは今のメールアドレスに届くコードかリンクなので、使えなくなった人は設定を開けない。
// お問い合わせでご本人と確かめてから流す（確かめ方は docs/deployment.md の「メールアドレスの変更」）。
//
//   使い方（本番の値を環境変数で渡す）:
//     cd apps/web
//     NEXT_PUBLIC_SUPABASE_URL=https://<ref>.supabase.co SUPABASE_SECRET_KEY=<secret キー> \
//     CHANGE_EMAIL_FROM=<今のメールアドレス> CHANGE_EMAIL_TO=<新しいメールアドレス> \
//       node scripts/change-email.mjs
//   ローカル: CHANGE_EMAIL_FROM=... CHANGE_EMAIL_TO=... pnpm --filter @sakini/web change:email
//
// STRIPE_SECRET_KEY も渡すと、有料会員の決済サービスの顧客のメールアドレス（領収書の送り先）もそろえる。
// 新しいメールアドレスをほかの人が使っているとき、審査用アカウント、退会済みの人は、何も変えずに止まる。
import { createClient } from "@supabase/supabase-js";
import Stripe from "stripe";

function fail(message) {
  console.error(message);
  process.exit(1);
}

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SECRET_KEY;
const from = process.env.CHANGE_EMAIL_FROM?.trim().toLowerCase();
const to = process.env.CHANGE_EMAIL_TO?.trim().toLowerCase();
if (!url || !key) {
  fail("NEXT_PUBLIC_SUPABASE_URL と SUPABASE_SECRET_KEY を設定してください（apps/web/.env.local）");
}
if (!from || !EMAIL.test(from)) fail("CHANGE_EMAIL_FROM に今のメールアドレスを設定してください");
if (!to || !EMAIL.test(to)) fail("CHANGE_EMAIL_TO に新しいメールアドレスを設定してください");
if (from === to) fail("今と新しいメールアドレスが同じです（何も変えていません）");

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

const user = await findUserByEmail(from);
if (!user) fail(`${from} の利用者が見つかりません（何も変えていません）`);
if (await findUserByEmail(to)) {
  fail(`${to} はほかの利用者が使っています（何も変えていません）`);
}
const profile = must(
  await admin.from("profiles").select("status").eq("user_id", user.id).maybeSingle(),
  "プロフィール",
);
if (!profile || profile.status === "deleted") {
  fail("退会済みの利用者です（何も変えていません）");
}
const review = must(
  await admin.from("review_accounts").select("role").eq("user_id", user.id).maybeSingle(),
  "審査用の印",
);
if (review)
  fail(
    "審査用アカウントです。scripts/review-account.mjs で作り直してください（何も変えていません）",
  );

// 運営が確かめたので、新しいメールアドレスでの確認は省く
must(
  await admin.auth.admin.updateUserById(user.id, { email: to, email_confirm: true }),
  "メールアドレスの変更",
);
console.log(`メールアドレスを変えました（利用者ID ${user.id}）`);
// 運営者の操作の記録に残す（設計判断 85。メールアドレスそのものは残さない）
must(
  await admin.from("operator_audit_log").insert({
    operator_id: null,
    action: "change_email",
    target_type: "user",
    target_id: user.id,
    target_user_id: user.id,
    detail: { by: "script" },
  }),
  "操作の記録",
);

const subscription = must(
  await admin.from("subscriptions").select("customer_id").eq("user_id", user.id).maybeSingle(),
  "有料会員の記録",
);
if (subscription?.customer_id) {
  const stripeKey = process.env.STRIPE_SECRET_KEY;
  if (stripeKey) {
    await new Stripe(stripeKey).customers.update(subscription.customer_id, { email: to });
    console.log("決済サービスの顧客のメールアドレスもそろえました");
  } else {
    console.log(
      `有料会員です。Stripe のダッシュボードで、顧客 ${subscription.customer_id} のメールアドレスも直してください`,
    );
  }
}
console.log("新しいメールアドレスに、変更が済んだこととログインの方法をお知らせしてください");
