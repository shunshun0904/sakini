import { PATHS } from "./onboarding";

/**
 * ログアウトしたあとに、ログインの画面で出す知らせ（Web とアプリで同じ文。設計判断 160）。
 * Web はログアウトのあと SIGNED_OUT_LOGIN_PATH に移して出し、アプリはログアウトの直前に付けた印で1回だけ出す
 */
export const SIGNED_OUT_TEXT = "ログアウトしました。";

/** すべての端末からログアウトする（設定。Web とアプリで同じ文。設計判断 238） */
export const SIGN_OUT_ALL_TEXT = {
  title: "すべての端末からログアウト",
  description:
    "端末をなくしたときや、ほかの人にログインされたかもしれないときに使います。この端末もログアウトします。ほかの端末で使えなくなるまで、長いときで1時間ほどかかります。",
  submit: "すべての端末からログアウトする",
  failed: "ログアウトできませんでした。通信状態を確認して、もう一度お試しください。",
} as const;

/** Web でログアウトしたあとに移る、ログインの画面の URL */
export const SIGNED_OUT_LOGIN_PATH = `${PATHS.login}?signed_out=1`;
