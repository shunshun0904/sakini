import "server-only";
import * as Sentry from "@sentry/nextjs";
import {
  API_ERROR_STATUS,
  DEFAULT_ERROR_MESSAGES,
  type ApiErrorBody,
  type ApiErrorCode,
} from "@sakini/shared";
import { NextResponse } from "next/server";
import type { z } from "zod";
import { redactError } from "@/lib/log-safety";

/**
 * Route Handler 共通の処理。エラーは { error: { code, message, details } } の形で返す
 * （@sakini/api-client が Web と Expo の両方でこの形を読む）。
 */

export class HttpError extends Error {
  readonly code: ApiErrorCode;
  readonly details?: Record<string, string>;

  constructor(code: ApiErrorCode, message?: string, details?: Record<string, string>) {
    super(message ?? DEFAULT_ERROR_MESSAGES[code]);
    this.code = code;
    if (details) this.details = details;
  }
}

export function errorResponse(
  code: ApiErrorCode,
  message?: string,
  details?: Record<string, string>,
): NextResponse<ApiErrorBody> {
  const body: ApiErrorBody = {
    error: {
      code,
      message: message ?? DEFAULT_ERROR_MESSAGES[code],
      ...(details ? { details } : {}),
    },
  };
  return NextResponse.json(body, {
    status: API_ERROR_STATUS[code],
    headers: { "Cache-Control": "no-store" },
  });
}

export function jsonResponse<T>(body: T, status = 200): NextResponse<T> {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

/** JSON の本文を読み、スキーマで検証する。失敗したら validation_error を投げる */
export async function parseJsonBody<S extends z.ZodType>(
  request: Request,
  schema: S,
): Promise<z.infer<S>> {
  let raw: unknown;
  try {
    const text = await request.text();
    raw = text ? JSON.parse(text) : {};
  } catch {
    throw new HttpError("validation_error", "リクエストの形式が正しくありません。");
  }
  const result = schema.safeParse(raw);
  if (!result.success) {
    const details: Record<string, string> = {};
    for (const issue of result.error.issues) {
      const key = issue.path.length > 0 ? issue.path.map(String).join(".") : "_";
      details[key] ??= issue.message;
    }
    const first = result.error.issues[0]?.message;
    throw new HttpError("validation_error", first ?? undefined, details);
  }
  return result.data;
}

/** Route Handler を包み、HttpError と想定外の例外を API のエラー形式にする */
export function withErrorHandling<Args extends unknown[]>(
  handler: (...args: Args) => Promise<Response>,
): (...args: Args) => Promise<Response> {
  return async (...args: Args) => {
    try {
      return await handler(...args);
    } catch (error) {
      if (error instanceof HttpError) {
        return errorResponse(error.code, error.message, error.details);
      }
      // ログには伏せた形で残す（DB のエラーの details に行の中身が載ることがある。設計判断 84）
      console.error("[api] unexpected error", redactError(error));
      // 想定外のエラーは Sentry に送る（HttpError は想定どおりの応答なので送らない）
      Sentry.captureException(error);
      return errorResponse("internal_error");
    }
  };
}

/** リクエスト元のIP（回数制限のキーに使う） */
export function clientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0]?.trim() || "unknown";
  return request.headers.get("x-real-ip") ?? "unknown";
}
