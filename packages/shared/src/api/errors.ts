/**
 * 利用者向けAPI（Next.js）のエラー形式。Web と Expo の両方がこの形で受け取る。
 *   { "error": { "code": "validation_error", "message": "…", "details": { … } } }
 */
export const API_ERROR_CODES = [
  "unauthorized",
  "forbidden",
  "not_found",
  "validation_error",
  "conflict",
  "precondition_failed",
  "rate_limited",
  "worker_unavailable",
  "internal_error",
] as const;

export type ApiErrorCode = (typeof API_ERROR_CODES)[number];

export type ApiErrorBody = {
  error: {
    code: ApiErrorCode;
    message: string;
    details?: Record<string, string>;
  };
};

export const API_ERROR_STATUS: Record<ApiErrorCode, number> = {
  unauthorized: 401,
  forbidden: 403,
  not_found: 404,
  validation_error: 400,
  conflict: 409,
  precondition_failed: 412,
  rate_limited: 429,
  worker_unavailable: 503,
  internal_error: 500,
};

export const DEFAULT_ERROR_MESSAGES: Record<ApiErrorCode, string> = {
  unauthorized: "ログインが必要です。もう一度ログインしてください。",
  forbidden: "この操作は行えません。",
  not_found: "対象が見つかりません。",
  validation_error: "入力内容を確認してください。",
  conflict: "すでに処理されています。画面を更新してください。",
  precondition_failed: "この操作を行う前に必要な手続きがあります。",
  rate_limited: "操作が続いたため、少し時間をおいてからお試しください。",
  worker_unavailable: "エージェントの準備ができませんでした。時間をおいてお試しください。",
  internal_error: "エラーが発生しました。時間をおいてお試しください。",
};

export function isApiErrorBody(value: unknown): value is ApiErrorBody {
  if (typeof value !== "object" || value === null) return false;
  const error = (value as { error?: unknown }).error;
  return (
    typeof error === "object" &&
    error !== null &&
    typeof (error as { code?: unknown }).code === "string" &&
    typeof (error as { message?: unknown }).message === "string"
  );
}
