import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

/**
 * Supabase の secret キー（service role）のクライアントを作ってよいファイル（設計判断 152。
 * docs/service-role-usage.md）。secret キーは RLS を越えて DB のすべてを読み書きできるので、使う所を増やさない。
 * 足すときは、本人のクライアント（requireRequestAuth が返す supabase）では足りないことを確かめ、
 * docs/service-role-usage.md の一覧にも足す。減らせたら、ここからも消す（security-checks.test.ts が確かめる）。
 * クライアントを引数で受け取る lib（suspension.ts など）は、型だけを読むので、ここに書かなくてよい
 */
const SUPABASE_ADMIN_FILES = [
  // 運営の API と管理画面（運営者で二要素認証まで済んだことを確かめてから使う）
  "src/app/api/admin/age-retries/[userId]/reset/route.ts",
  "src/app/api/admin/age-verifications/[id]/review/route.ts",
  "src/app/api/admin/ai-chat-flags/[id]/resolve/route.ts",
  "src/app/api/admin/ai-chat/route.ts",
  "src/app/api/admin/ai-reports/[id]/resolve/route.ts",
  "src/app/api/admin/areas/route.ts",
  "src/app/api/admin/conversation-flags/[id]/resolve/route.ts",
  "src/app/api/admin/message-cautions/[id]/review/route.ts",
  "src/app/api/admin/moderation/route.ts",
  "src/app/api/admin/notices/[id]/email/route.ts",
  "src/app/api/admin/notices/[id]/end/route.ts",
  "src/app/api/admin/notices/route.ts",
  "src/app/api/admin/phase/route.ts",
  "src/app/api/admin/photos/[id]/review/route.ts",
  "src/app/api/admin/referrals/[inviteeId]/route.ts",
  "src/app/api/admin/reports/[id]/resolve/route.ts",
  "src/app/api/admin/test-matching/route.ts",
  "src/app/api/admin/test-matching/testers/[userId]/route.ts",
  "src/app/api/admin/test-matching/testers/route.ts",
  "src/lib/admin-page.ts",
  // 本人の操作のうち、本人が書けない列や、相手の行に触れるもの（減らす計画の 5.〜7.）
  "src/app/api/account/delete/route.ts",
  "src/app/api/age-verifications/route.ts",
  "src/app/api/agent/generate/route.ts",
  "src/app/api/area/route.ts",
  "src/app/api/billing/checkout/route.ts",
  "src/app/api/billing/google-play/account/route.ts",
  "src/app/api/billing/google-play/purchases/route.ts",
  "src/app/api/consent/route.ts",
  "src/app/api/location/route.ts",
  "src/app/api/proposals/[id]/respond/route.ts",
  "src/app/api/questionnaire/matching-count/route.ts",
  "src/app/api/questionnaire/route.ts",
  "src/app/api/settings/route.ts",
  "src/lib/discover.ts",
  // システムの書き込み（端末と通信元・退会の手前の選択・ご意見・決済の通知・メッセージのすぐのプッシュ通知）
  "src/app/api/account/device/route.ts",
  "src/app/api/account/push-token/route.ts",
  "src/app/api/account/withdrawal-choice/route.ts",
  "src/app/api/billing/webhook/route.ts",
  "src/app/api/contact/route.ts",
  "src/app/api/messages/[id]/notify/route.ts",
  // 回数制限：ログインしていない人の分（IP で数える。お問い合わせ）と、作れなかったサンプル会話の分を戻す
  // （本人が戻せると上限の意味がなくなるので、戻す関数は本人のトークンでは呼べない。設計判断 166）
  "src/lib/rate-limit.ts",
];

/** ファイルの名前の [id] や (site) を、glob の記号でなく文字そのものとして扱う */
const literalGlob = (file) => file.replace(/[[\]()*?{}!+@]/g, "\\$&");

const SUPABASE_ADMIN_MESSAGE =
  "secret キー（service role）のクライアントは、決めたファイルだけが使う（設計判断 152）。本人のクライアント（requireRequestAuth が返す supabase）で足りないかを確かめ、どうしても要るときは eslint.config.mjs の SUPABASE_ADMIN_FILES と docs/service-role-usage.md に足す。型（SupabaseAdminClient）だけなら使える";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    files: ["src/**/*.{ts,tsx}"],
    ignores: [...SUPABASE_ADMIN_FILES.map(literalGlob), "src/**/*.test.{ts,tsx}"],
    rules: {
      "@typescript-eslint/no-restricted-imports": [
        "error",
        {
          // "@/lib/supabase/admin" も、相対の道（"../supabase/admin" など）も止める
          patterns: [
            {
              group: ["**/supabase/admin"],
              message: SUPABASE_ADMIN_MESSAGE,
              allowTypeImports: true,
            },
          ],
        },
      ],
    },
  },
  {
    // secret キーそのものは、クライアントを作る lib/supabase/admin.ts だけが読む
    files: ["src/**/*.{ts,tsx}"],
    ignores: ["src/lib/supabase/admin.ts", "src/lib/server-env.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector: "MemberExpression[property.name='supabaseSecretKey']",
          message: "secret キーは src/lib/supabase/admin.ts だけが読む（設計判断 152）",
        },
        {
          selector: "MemberExpression[property.name='SUPABASE_SECRET_KEY']",
          message: "secret キーは src/lib/server-env.ts だけが読む（設計判断 152）",
        },
        {
          // ロードバランサーの裏では、サーバーの起動の設定（https://0.0.0.0:3000）になる
          selector: "MemberExpression[property.name='origin'][object.property.name='nextUrl']",
          message:
            "request.nextUrl.origin はブラウザが開いた URL ではない（コンテナでは https://0.0.0.0:3000）。同じサイトへ移すときは @/lib/redirect-response の redirectToPath（相対のパス）を使う（設計判断 159）",
        },
      ],
    },
  },
  globalIgnores([
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    "playwright-report/**",
    "test-results/**",
    // 企業サイトは agent_dynamics のリポジトリから写したまま出す（設計判断 181。scripts/sync-corporate-site.mjs）
    "public/corporate/**",
  ]),
]);

export default eslintConfig;
