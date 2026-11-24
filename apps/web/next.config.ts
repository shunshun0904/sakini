import path from "node:path";
import type { NextConfig } from "next";

const securityHeaders = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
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
