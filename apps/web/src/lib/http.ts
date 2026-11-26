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
import { redactError } from "@sakini/shared";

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
  return validate(schema, raw);
}

/** URL の問い合わせ（? より後ろ）を、スキーマで検証する。同じ名前が2つあるときは後の値を使う */
export function parseSearchParams<S extends z.ZodType>(request: Request, schema: S): z.infer<S> {
  return validate(schema, Object.fromEntries(new URL(request.url).searchParams));
}

function validate<S extends z.ZodType>(schema: S, raw: unknown): z.infer<S> {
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

/**
 * リクエスト元の IP（回数制限のキーと、不正な複数アカウントの検出に使う。設計判断 100）。
 * ロードバランサー（ALB）は X-Forwarded-For の最後に、接続してきた相手の IP を足すので、最後の値を使う。
 * 先頭の値は送り手が自由に書けるため使わない（書き換えて回数制限を逃れられないように）。
 * 手元では、Next.js が接続元を入れる
 */
export function clientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const last = forwarded
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean)
      .at(-1);
    return last || "unknown";
  }
  return request.headers.get("x-real-ip") ?? "unknown";
}
