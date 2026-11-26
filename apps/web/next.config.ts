import path from "node:path";
import type { NextConfig } from "next";

const securityHeaders = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  // 位置情報は、このサイトの画面だけに許す（設定で同意した人だけが使う。埋め込まれた他のサイトには許さない。設計判断 118）
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(self)" },
  // https で開いたあとは、1年間 http で開かない（設計判断 87）。http の開発では、ブラウザが無視する。
  // 同じドメインのほかのサブドメインに影響しないよう、includeSubDomains は付けない
  { key: "Strict-Transport-Security", value: "max-age=31536000" },
];

// コンテナ（AWS の ECS）に入れるときだけ、動かすのに要るファイルを .next/standalone にまとめる
// （apps/web/Dockerfile が NEXT_OUTPUT=standalone を付けてビルドする）。開発・E2E の next start は今のまま
const standalone = process.env.NEXT_OUTPUT === "standalone";

const nextConfig: NextConfig = {
  // 共有パッケージは TypeScript のまま参照する（Expo 版でも同じパッケージを使う）
  transpilePackages: ["@sakini/shared", "@sakini/api-client"],
  ...(standalone
    ? {
        output: "standalone" as const,
        // モノレポの packages/* も含めるため、リポジトリの根から依存をたどる
        outputFileTracingRoot: path.join(import.meta.dirname, "../.."),
        // 入れ替えの途中で古い画面と新しいサーバーが混ざったら、ページを読み直させる
        ...(process.env.DEPLOYMENT_VERSION ? { deploymentId: process.env.DEPLOYMENT_VERSION } : {}),
      }
    : {}),
  poweredByHeader: false,
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;
