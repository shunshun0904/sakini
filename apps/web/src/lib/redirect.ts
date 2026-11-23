/**
 * ログイン後などの遷移先を、同じサイト内のパスだけに制限する（オープンリダイレクト対策）。
 */
export function safeNextPath(value: string | null | undefined, fallback = "/onboarding"): string {
  if (!value) return fallback;
  if (!value.startsWith("/") || value.startsWith("//") || value.startsWith("/\\")) return fallback;
  try {
    const url = new URL(value, "http://localhost");
    if (url.origin !== "http://localhost") return fallback;
    return url.pathname + url.search;
  } catch {
    return fallback;
  }
}
