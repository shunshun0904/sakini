import { TERMS_VERSION } from "@sakini/shared";
import type { AppApi } from "./api";

/**
 * いまの規約の版を読み直すまでの長さ（10分）。規約の改定はまれなので、画面を開くたびには読まない。
 * 改定して Web を出し直すと、遅くともこの長さのあとに同意の画面が出る
 */
export const TERMS_VERSION_TTL_MS = 10 * 60 * 1000;

let cached: { version: string; fetchedAt: number } | null = null;
let inflight: Promise<string> | null = null;

/**
 * いまの規約の版（Web のサーバーの TERMS_VERSION。GET /api/consent。設計判断 175）。
 * アプリに組み込んだ版は、Web より古いことも新しいこともあるので、同意済みかの判定と、同意のときに送る版には
 * サーバーの版を使う。読めないとき（電波が悪い・まだ古い Web）は、前に読んだ版を、まだ読めていなければ
 * 組み込んだ版を使う（例外は投げない）
 */
export function currentTermsVersion(
  api: Pick<AppApi, "termsVersion">,
  now: number = Date.now(),
): Promise<string> {
  if (cached && now - cached.fetchedAt < TERMS_VERSION_TTL_MS) {
    return Promise.resolve(cached.version);
  }
  // 同時に開いた画面が読みに行っても、問い合わせは1回にまとめる
  inflight ??= api
    .termsVersion()
    .then(({ termsVersion }) => {
      cached = { version: termsVersion, fetchedAt: now };
      return termsVersion;
    })
    .catch(() => cached?.version ?? TERMS_VERSION)
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

/** 覚えた版を忘れる（同意を送って、版が古いと断られたとき。次は読み直す） */
export function forgetTermsVersion(): void {
  cached = null;
}
