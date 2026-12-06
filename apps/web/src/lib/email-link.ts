import type { AuthError, EmailOtpType, Session, User } from "@supabase/supabase-js";
import { PATHS } from "@sakini/shared";
import { safeNextPath } from "@/lib/redirect";

/**
 * メールのリンク（/auth/confirm?token_hash=…&type=…&next=…）を開いた画面の決まり（設計判断 183）。
 * 開いただけでは確かめず、ボタンを押したときに、利用者のブラウザから Supabase へ確かめる。
 * - Supabase の確かめの回数の上限は IP ごと。サーバーで確かめると、全員分がサーバーの1つの IP に数えられ、
 *   誰かが偽のリンクを開き続けると、全員がリンクで入れなくなる。ブラウザで確かめれば、その人の IP に数えられる
 * - メールの安全確認の仕組み（届いたメールのリンクを先に開いて調べるもの）が開いても、リンクは使われずに残る
 * PKCE と違い、リンクを別のブラウザで開いても使える
 */

const OTP_TYPES: readonly EmailOtpType[] = [
  "email",
  "magiclink",
  "signup",
  "invite",
  "recovery",
  "email_change",
];

export type EmailLink = {
  type: EmailOtpType;
  tokenHash: string;
  /** ログインのあとに移る、サイトの中のパス */
  next: string;
  /**
   * メールアドレスのない人の登録（設計判断 211）。確かめ方はメールアドレスの変更（email_change）と同じで、
   * メールの文面とリンクの purpose=register だけが違う（文言と、済んだあとの案内を分ける）
   */
  registration: boolean;
};

type SearchParams = Record<string, string | string[] | undefined>;

function single(value: string | string[] | undefined): string | null {
  return typeof value === "string" ? value : null;
}

/**
 * リンクの問い合わせを読む。形が違えば null（確かめずに無効として扱う）。
 * ログインできるかは、必ずボタンを押したあとの確かめ（Supabase がトークンを確かめる）で決まる
 */
export function parseEmailLink(searchParams: SearchParams): EmailLink | null {
  const tokenHash = single(searchParams.token_hash);
  const type = single(searchParams.type) as EmailOtpType | null;
  if (!tokenHash || !type || !OTP_TYPES.includes(type)) return null;
  return {
    type,
    tokenHash,
    next: safeNextPath(single(searchParams.next)),
    registration: isRegistrationLink(type, searchParams),
  };
}

/** メールアドレスの登録のリンクか（設計判断 211。メールの文面が付ける purpose=register） */
export function isRegistrationLink(type: string | null, searchParams: SearchParams): boolean {
  return type === "email_change" && single(searchParams.purpose) === "register";
}

/**
 * リンクが無効・期限切れのときに移る先。メールアドレスの変更と登録は、ログインが要らない結果のページ
 * （アプリの人も、メールのリンクからブラウザで開く。設計判断 82・211）
 */
export function invalidEmailLinkPath(type: string | null, registration = false): string {
  if (type !== "email_change") return `${PATHS.login}?error=link_invalid`;
  return `${PATHS.emailChanged}?status=invalid${registration ? "&purpose=register" : ""}`;
}

type VerifyResult = {
  data: { user: User | null; session: Session | null };
  error: AuthError | null;
};

export type EmailLinkResult =
  /** 移る（確かめられた・リンクが無効か期限切れ） */
  | { status: "redirect"; path: string }
  /** 確かめが続いて Supabase に止められた（429）。時間をおいて、同じ画面で押し直せる */
  | { status: "rate_limited" }
  /** 通信が切れた・Supabase が応えない。リンクはまだ使えるかもしれないので、同じ画面で押し直せる */
  | { status: "failed" };

/** ボタンを押したときの確かめ。verify はブラウザの Supabase のクライアントの verifyOtp */
export async function confirmEmailLink(
  link: EmailLink,
  deps: {
    verify: (params: { type: EmailOtpType; token_hash: string }) => Promise<VerifyResult>;
    /** メールアドレスを変えたら、決済サービスの顧客のメールアドレスもそろえる（POST /api/billing/email。設計判断 82） */
    syncBillingEmail: () => Promise<unknown>;
    /**
     * メールのリンクでログインできたときに、前回のログインの方法（メール）を覚える（設計判断 216）。
     * メールアドレスの変更・登録は、ほかの方法でログインしたままなので覚えない
     */
    rememberLogin?: () => void;
  },
): Promise<EmailLinkResult> {
  let result: VerifyResult;
  try {
    result = await deps.verify({ type: link.type, token_hash: link.tokenHash });
  } catch {
    return { status: "failed" };
  }

  const { data, error } = result;
  if (error) {
    if (error.status === 429) return { status: "rate_limited" };
    // 状態の番号がない（通信の失敗）・500 番台（Supabase の側の失敗）は、リンクの無効とは限らない
    if (!error.status || error.status >= 500) return { status: "failed" };
    return { status: "redirect", path: invalidEmailLinkPath(link.type, link.registration) };
  }

  if (link.type === "email_change") {
    // 新しいメールアドレスで確かめたら変わる。前のメールアドレスでも確かめる設定（Secure email change）の
    // ときは、片方だけでは変わらない（user.new_email が残るか、ログインの状態が返らない）。
    // メールアドレスのない人の登録（設計判断 211）は、前のメールアドレスがないので、1回で済む
    const user = data.user;
    const done = Boolean(user?.email) && !user?.new_email && data.session !== null;
    if (done) {
      // そろえられなくても、変更そのものは済んでいるので止めない（失敗はサーバーが記録に残す）
      await deps.syncBillingEmail().catch(() => undefined);
    }
    const status = !done ? "pending" : link.registration ? "registered" : null;
    return {
      status: "redirect",
      path: status ? `${PATHS.emailChanged}?status=${status}` : PATHS.emailChanged,
    };
  }

  deps.rememberLogin?.();
  return { status: "redirect", path: link.next };
}
