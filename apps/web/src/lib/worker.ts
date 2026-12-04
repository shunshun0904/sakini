import "server-only";
import { HttpError } from "@/lib/http";
import { serverEnv } from "@/lib/server-env";

/**
 * ワーカーを待つ秒数。サンプル会話は20〜33秒かかる（12回の発言と2回の判定）。
 * 本番では間に Service Connect があり、そこで待つ秒数（infra/terraform の worker_request_timeout_seconds）は
 * これより長くしておく。指定しないと15秒で切れ、サンプル会話が毎回失敗していた（設計判断 165。
 * ずれていないかは worker.test.ts が確かめる）
 */
export const WORKER_TIMEOUT_SECONDS = 60;

/**
 * Python ワーカーの内部API（/internal/*）を呼ぶ。内部APIは公開せず、Next.js のサーバーから
 * 共有シークレット（X-Internal-Secret）を付けて呼ぶ（設計書「API一覧」）。
 * errors：ワーカーの状態の番号ごとに、利用者に返すエラー（API ごとに文言を替えるとき。ない番号は下の既定のとおり）
 */
export async function callWorker<T>(
  path: `/internal/${string}`,
  body: unknown,
  errors: Partial<Record<number, HttpError>> = {},
): Promise<T> {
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
      signal: AbortSignal.timeout(WORKER_TIMEOUT_SECONDS * 1000),
    });
  } catch (error) {
    console.error("[worker] request failed", path, error);
    throw new HttpError("worker_unavailable");
  }

  if (!response.ok) {
    // 応答の本文は残さない（入力の確かめの失敗では、質問票の回答などがそのまま返ることがある。設計判断 84）
    await response.body?.cancel().catch(() => undefined);
    console.error("[worker] error response", path, response.status);
    const mapped = errors[response.status];
    if (mapped) throw mapped;
    if (response.status === 404) throw new HttpError("not_found");
    if (response.status === 409 || response.status === 412) {
      throw new HttpError("precondition_failed");
    }
    throw new HttpError("worker_unavailable");
  }

  return (await response.json()) as T;
}
