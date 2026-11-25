/**
 * ログと Sentry に個人情報を残さない（設計判断 84）。
 * メールアドレスと、DB（Postgres）のエラーに載る行の中身（Failing row contains … や Key (…)=(…)）を伏せる。
 * Web（サーバーとブラウザ）とアプリの両方で使う（Node.js にも DOM にも頼らない）
 */
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const FAILING_ROW = /Failing row contains \(.*$/gm;
const KEY_VALUE = /Key \(.*?\)=\(.*?\)/g;

export function redactText(text: string): string {
  return text
    .replace(FAILING_ROW, "Failing row contains (省略)")
    .replace(KEY_VALUE, "Key (省略)")
    .replace(EMAIL, "[メールアドレス]");
}

/** 文字列を伏せる（入れ子の配列・オブジェクトの中も） */
export function redactDeep<T>(value: T): T {
  if (typeof value === "string") return redactText(value) as T;
  if (Array.isArray(value)) return value.map((item) => redactDeep(item)) as T;
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, item]) => [
        key,
        redactDeep(item),
      ]),
    ) as T;
  }
  return value;
}

/**
 * ログに出してよい形にする。Supabase のエラーの details（行の中身が載ることがある）は落とし、
 * 名前・コード・文・スタックだけを、伏せてから残す
 */
export function redactError(error: unknown): unknown {
  if (error instanceof Error) {
    const code = (error as { code?: unknown }).code;
    return {
      name: error.name,
      ...(typeof code === "string" ? { code } : {}),
      message: redactText(error.message),
      ...(error.stack ? { stack: redactText(error.stack) } : {}),
    };
  }
  if (error && typeof error === "object") {
    const { code, message, hint } = error as Record<string, unknown>;
    return {
      ...(typeof code === "string" ? { code } : {}),
      ...(typeof message === "string" ? { message: redactText(message) } : {}),
      ...(typeof hint === "string" ? { hint: redactText(hint) } : {}),
    };
  }
  return typeof error === "string" ? redactText(error) : error;
}
