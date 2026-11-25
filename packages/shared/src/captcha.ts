import { z } from "zod";

/**
 * 機械による登録・ログインのコードの大量送信を防ぐ確認（CAPTCHA）。Cloudflare Turnstile を使う（設計判断 109）。
 * Supabase の Auth で有効にすると、コードを送る・パスワードでログインするときに、確認で得たトークンが要る
 * （コードを入れる・Google でログインするときは要らない）。
 *
 * スマホアプリでは Turnstile が動かないため、Web のこの画面を WebView で開き、トークンを受け取る。
 * この画面にはリンクを置かず、アプリの WebView はこの画面と Turnstile のほかへは進ませない
 * （アプリから支払いへ行き着く Web を開かないため。設計判断 70）。
 */
export const CAPTCHA_PAGE_PATH = "/captcha";

/** Turnstile の部品を配る Cloudflare の場所（Web の CSP と、アプリの WebView の行き先で許す） */
export const TURNSTILE_ORIGIN = "https://challenges.cloudflare.com";

/** Turnstile の読み込み（自分で描く形。部品は画面から turnstile.render で置く） */
export const TURNSTILE_SCRIPT_URL = `${TURNSTILE_ORIGIN}/turnstile/v0/api.js?render=explicit`;

/** Web の確認の画面から、アプリへ送る知らせ */
export const captchaMessageSchema = z.discriminatedUnion("type", [
  /** 確認が済んだ。トークンは一度だけ使え、5分で切れる */
  z.object({ type: z.literal("captcha-token"), token: z.string().min(1).max(4096) }),
  /** トークンが切れた。新しいトークンを待つ */
  z.object({ type: z.literal("captcha-expired") }),
  /** 確認を読み込めなかった・失敗した */
  z.object({ type: z.literal("captcha-error") }),
  /** Web で確認を使っていない（サイトキーがない）。トークンなしで送る */
  z.object({ type: z.literal("captcha-disabled") }),
]);
export type CaptchaMessage = z.infer<typeof captchaMessageSchema>;

/** WebView から届いた文字列を読む。形が違うもの（ほかのページの知らせなど）は null */
export function parseCaptchaMessage(data: string): CaptchaMessage | null {
  let value: unknown;
  try {
    value = JSON.parse(data);
  } catch {
    return null;
  }
  const result = captchaMessageSchema.safeParse(value);
  return result.success ? result.data : null;
}
