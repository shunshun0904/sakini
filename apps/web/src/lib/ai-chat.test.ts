import { afterEach, describe, expect, it, vi } from "vitest";
import { AI_CHAT_ERROR_TEXT, AI_CHAT_PENDING_MS } from "@sakini/shared";

vi.mock("server-only", () => ({}));
vi.mock("@sentry/nextjs", () => ({ captureException: vi.fn() }));
vi.mock("@/lib/server-env", () => ({
  serverEnv: { workerUrl: "http://worker.test", workerSharedSecret: "secret" },
}));

const { aiChatBeginError, aiChatWorkerErrors, toAiChatUsage, visibleAiChatTurns } =
  await import("./ai-chat");
const { callWorker } = await import("./worker");

const NOW = Date.parse("2026-12-04T12:00:00+09:00");

function turn(id: number, createdAt: string, answer: string | null) {
  return {
    id,
    question: `質問${id}`,
    answer,
    created_at: createdAt,
    answered_at: answer === null ? null : createdAt,
  };
}

describe("AIとの会話の API（設計判断 190）", () => {
  it("質問を受け付けなかった理由を、利用者への文言に替える（話せない理由は分けない）", () => {
    const disabled = aiChatBeginError({ code: "0A000" });
    const unavailable = aiChatBeginError({ code: "55000" });
    expect(disabled?.code).toBe("precondition_failed");
    expect(disabled?.message).toBe(AI_CHAT_ERROR_TEXT.unavailable);
    expect(unavailable?.message).toBe(disabled?.message);

    expect(aiChatBeginError({ code: "P0002" })?.code).toBe("not_found");
    expect(aiChatBeginError({ code: "55P03" })).toMatchObject({
      code: "conflict",
      message: AI_CHAT_ERROR_TEXT.busy,
    });
    expect(aiChatBeginError({ code: "54000", hint: "turns" })).toMatchObject({
      code: "rate_limited",
      message: AI_CHAT_ERROR_TEXT.turnsLimited,
    });
    expect(aiChatBeginError({ code: "54000", hint: "people" })).toMatchObject({
      code: "rate_limited",
      message: AI_CHAT_ERROR_TEXT.peopleLimited,
    });
    expect(aiChatBeginError({ code: "53000" })).toMatchObject({
      code: "worker_unavailable",
      message: AI_CHAT_ERROR_TEXT.tokenLimited,
    });
    expect(aiChatBeginError({ code: "22023" })?.code).toBe("validation_error");
    // 知らない失敗は、呼ぶ側がそのまま投げる（ログと Sentry に残る）
    expect(aiChatBeginError({ code: "XX000" })).toBeNull();
    expect(aiChatBeginError({})).toBeNull();
  });

  it("返事を作っている質問は出し、3分より前から返事のない質問は出さない（古い順）", () => {
    const rows = [
      turn(3, "2026-12-04T11:59:00+09:00", null),
      turn(1, "2026-12-04T11:00:00+09:00", "答え1"),
      turn(2, "2026-12-04T11:50:00+09:00", null),
    ];
    const visible = visibleAiChatTurns(rows, NOW);
    expect(visible.map((t) => t.id)).toEqual([1, 3]);
    expect(visible[0]).toEqual({
      id: 1,
      question: "質問1",
      answer: "答え1",
      createdAt: "2026-12-04T11:00:00+09:00",
      answeredAt: "2026-12-04T11:00:00+09:00",
    });
    expect(visible[1]?.answer).toBeNull();
    // ちょうど3分たったものは出さない
    const edge = new Date(NOW - AI_CHAT_PENDING_MS).toISOString();
    expect(visibleAiChatTurns([turn(4, edge, null)], NOW)).toEqual([]);
  });

  it("今日の回数と人数を返す", () => {
    expect(
      toAiChatUsage({ turns_today: 2, turns_per_day: 10, people_today: 1, people_per_day: 3 }),
    ).toEqual({ turnsToday: 2, turnsPerDay: 10, peopleToday: 1, peoplePerDay: 3 });
  });
});

describe("ワーカーの失敗の文言（callWorker の errors）", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function workerReturns(status: number) {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ detail: "x" }), { status })),
    );
  }

  it.each([
    [409, "conflict", AI_CHAT_ERROR_TEXT.replyFailed],
    [412, "precondition_failed", AI_CHAT_ERROR_TEXT.unavailable],
    [422, "validation_error", AI_CHAT_ERROR_TEXT.contactBlocked],
  ])("状態 %i は %s（AIとの会話の文言）", async (status, code, message) => {
    workerReturns(status);
    await expect(
      callWorker("/internal/ai-chats/reply", { turn_id: 1 }, aiChatWorkerErrors()),
    ).rejects.toMatchObject({ code, message });
  });

  it("errors にない状態は、今までどおりの既定（503 は AI の準備ができない）", async () => {
    workerReturns(503);
    await expect(
      callWorker("/internal/ai-chats/reply", { turn_id: 1 }, aiChatWorkerErrors()),
    ).rejects.toMatchObject({ code: "worker_unavailable" });
  });

  it("errors を渡さなければ、409 と 412 は今までどおり precondition_failed", async () => {
    workerReturns(409);
    await expect(callWorker("/internal/sessions/preview", {})).rejects.toMatchObject({
      code: "precondition_failed",
    });
  });

  it("成功したら本文を返す", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ answer: "こんにちは" }), { status: 200 })),
    );
    await expect(
      callWorker<{ answer: string }>("/internal/ai-chats/reply", { turn_id: 1 }),
    ).resolves.toEqual({ answer: "こんにちは" });
  });
});
