import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  globalIgnores([
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    "playwright-report/**",
    "test-results/**",
    // 企業サイトは agent_dynamics のリポジトリから写したまま出す（設計判断 154。scripts/sync-corporate-site.mjs）
    "public/corporate/**",
  ]),
]);

export default eslintConfig;
