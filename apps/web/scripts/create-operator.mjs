// 運営者ロール（app_metadata.role = "operator"）を付ける。利用者がいなければ作る。
//   使い方: pnpm --filter @sakini/web operator:create ops@example.com
// app_metadata は service role でしか変更できないため、この操作はサーバー側の鍵で行う。
import { createClient } from "@supabase/supabase-js";

const email = process.argv[2]?.trim().toLowerCase();
if (!email || !email.includes("@")) {
  console.error("使い方: pnpm --filter @sakini/web operator:create <メールアドレス>");
  process.exit(1);
}

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SECRET_KEY;
if (!url || !key) {
  console.error(
    "NEXT_PUBLIC_SUPABASE_URL と SUPABASE_SECRET_KEY を設定してください（apps/web/.env.local）",
  );
  process.exit(1);
}

const admin = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });

async function findUserByEmail(target) {
  for (let page = 1; ; page += 1) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw error;
    const found = data.users.find((u) => u.email?.toLowerCase() === target);
    if (found) return found;
    if (data.users.length < 200) return null;
  }
}

let user = await findUserByEmail(email);
if (!user) {
  const { data, error } = await admin.auth.admin.createUser({ email, email_confirm: true });
  if (error) throw error;
  user = data.user;
  console.log(`利用者を作成しました: ${email}`);
}

const { error } = await admin.auth.admin.updateUserById(user.id, {
  app_metadata: { ...user.app_metadata, role: "operator" },
});
if (error) throw error;
console.log(`運営者ロールを付けました: ${email}（${user.id}）`);
console.log("すでにログイン中の場合は、ログインし直すとロールが反映されます。");
