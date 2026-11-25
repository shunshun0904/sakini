import "server-only";
import { HttpError } from "@/lib/http";
import { serverEnv } from "@/lib/server-env";

/**
 * Python ワーカーの内部API（/internal/*）を呼ぶ。内部APIは公開せず、Next.js のサーバーから
 * 共有シークレット（X-Internal-Secret）を付けて呼ぶ（設計書「API一覧」）。
 */
export async function callWorker<T>(path: `/internal/${string}`, body: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${serverEnv.workerUrl}${path}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Internal-Secret": serverEnv.workerSharedSecret,
      },
      body: JSON.stringify(body),
      cache: "no-store",
      signal: AbortSignal.timeout(60_000),
    });
  } catch (error) {
    console.error("[worker] request failed", path, error);
    throw new HttpError("worker_unavailable");
  }

  if (!response.ok) {
    // 応答の本文は残さない（入力の確かめの失敗では、質問票の回答などがそのまま返ることがある。設計判断 84）
    await response.body?.cancel().catch(() => undefined);
    console.error("[worker] error response", path, response.status);
    if (response.status === 404) throw new HttpError("not_found");
    if (response.status === 409 || response.status === 412) {
      throw new HttpError("precondition_failed");
    }
    throw new HttpError("worker_unavailable");
  }

  return (await response.json()) as T;
}
