import { PATHS } from "./onboarding";

/**
 * ログアウトしたあとに、ログインの画面で出す知らせ（Web とアプリで同じ文。設計判断 160）。
 * Web はログアウトのあと SIGNED_OUT_LOGIN_PATH に移して出し、アプリはログアウトの直前に付けた印で1回だけ出す
 */
export const SIGNED_OUT_TEXT = "ログアウトしました。";

/** Web でログアウトしたあとに移る、ログインの画面の URL */
export const SIGNED_OUT_LOGIN_PATH = `${PATHS.login}?signed_out=1`;
