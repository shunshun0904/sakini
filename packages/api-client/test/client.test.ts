import { describe, expect, it, vi } from "vitest";
import { ApiError, createApiClient } from "../src";

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("createApiClient", () => {
  it("Expo 用：baseUrl と Bearer トークンを付けて呼ぶ", async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse(200, { inServiceArea: true, status: "onboarding", next: "/onboarding/age" }),
    );
    const client = createApiClient({
      baseUrl: "https://sakini.example/",
      getAccessToken: async () => "token-123",
      fetch: fetchMock as unknown as typeof fetch,
    });

    const result = await client.setArea({ prefecture: "13" });

    expect(result.next).toBe("/onboarding/age");
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://sakini.example/api/area");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer token-123");
    expect(init.credentials).toBe("omit");
  });

  it("Web 用：同一オリジンで Cookie を使い、Authorization を付けない", async () => {
    const fetchMock = vi.fn(async () => jsonResponse(200, { ok: true }));
    const client = createApiClient({ fetch: fetchMock as unknown as typeof fetch });

    await client.contact({
      email: "a@example.com",
      category: "general",
      message: "問い合わせの本文です。",
    });

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/contact");
    expect((init.headers as Record<string, string>).Authorization).toBeUndefined();
    expect(init.credentials).toBe("same-origin");
  });

  it("さがすの一覧：指定した条件だけを問い合わせに付ける（設計判断 122）", async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse(200, {
        state: "ready",
        items: [],
        nextPage: null,
        dailyPicks: 3,
        picksLeft: 3,
        bonusPicks: 0,
        maxBonusPicks: 7,
      }),
    );
    const client = createApiClient({ fetch: fetchMock as unknown as typeof fetch });

    await client.discover.list();
    await client.discover.list({ minAge: 25, prefecture: "13", page: 1 });

    const urls = fetchMock.mock.calls.map((call) => (call as unknown as [string])[0]);
    expect(urls).toEqual(["/api/discover", "/api/discover?minAge=25&prefecture=13&page=1"]);
  });

  it("ログインボーナス：POST で受け取り、たまったか・残り・上限を返す（設計判断 123）", async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse(200, { granted: true, bonusPicks: 2, maxBonusPicks: 7 }),
    );
    const client = createApiClient({ fetch: fetchMock as unknown as typeof fetch });

    await expect(client.discover.claimBonus()).resolves.toEqual({
      granted: true,
      bonusPicks: 2,
      maxBonusPicks: 7,
    });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/discover/bonus");
    expect(init.method).toBe("POST");
  });

  it("いまの規約の版：GET /api/consent を読む（設計判断 175）", async () => {
    const fetchMock = vi.fn(async () => jsonResponse(200, { termsVersion: "2026-11-30" }));
    const client = createApiClient({
      baseUrl: "https://sakini.example",
      getAccessToken: async () => null,
      fetch: fetchMock as unknown as typeof fetch,
    });

    expect(await client.termsVersion()).toEqual({ termsVersion: "2026-11-30" });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://sakini.example/api/consent");
    expect(init.method).toBe("GET");
    // ログインしていなくても読める（トークンがなければ付けない）
    expect((init.headers as Record<string, string>).Authorization).toBeUndefined();
  });

  it("送れたメッセージをすぐ知らせる：POST /api/messages/{id}/notify（設計判断 178）", async () => {
    const fetchMock = vi.fn(async () => jsonResponse(200, { ok: true }));
    const client = createApiClient({
      baseUrl: "https://sakini.example",
      getAccessToken: async () => "token-123",
      fetch: fetchMock as unknown as typeof fetch,
    });

    await expect(client.notifyMessage("6f1d0e0a-1111-4222-8333-944455556666")).resolves.toEqual({
      ok: true,
    });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(
      "https://sakini.example/api/messages/6f1d0e0a-1111-4222-8333-944455556666/notify",
    );
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer token-123");
  });

  it("ブロックの一覧と解除、さがすで非表示：パスとメソッド（設計判断 182）", async () => {
    const userId = "6f1d0e0a-1111-4222-8333-944455556666";
    const item = { userId, displayName: null, createdAt: "2026-12-03T00:00:00Z" };
    // 一覧（GET）は items を、ほか（POST・DELETE）は ok を返す
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) =>
      jsonResponse(200, init.method === "GET" ? { items: [item] } : { ok: true }),
    );
    const client = createApiClient({
      baseUrl: "https://sakini.example",
      getAccessToken: async () => "token-123",
      fetch: fetchMock as unknown as typeof fetch,
    });

    await expect(client.blocks()).resolves.toEqual({ items: [item] });
    await expect(client.unblock(userId)).resolves.toEqual({ ok: true });
    await expect(client.discover.hide({ userId })).resolves.toEqual({ ok: true });
    await expect(client.discover.unhide(userId)).resolves.toEqual({ ok: true });
    await expect(client.discover.hidden()).resolves.toEqual({ items: [item] });

    const calls = (fetchMock.mock.calls as unknown as [string, RequestInit][]).map(
      ([url, init]) => [init.method, url.replace("https://sakini.example", ""), init.body ?? null],
    );
    expect(calls).toEqual([
      ["GET", "/api/blocks", null],
      ["DELETE", `/api/blocks/${userId}`, null],
      ["POST", "/api/discover/hidden", JSON.stringify({ userId })],
      ["DELETE", `/api/discover/hidden/${userId}`, null],
      ["GET", "/api/discover/hidden", null],
    ]);
  });

  it("知り合いを避ける：一覧・登録・削除のパスとメソッド（設計判断 207）", async () => {
    const id = "6f1d0e0a-1111-4222-8333-944455556666";
    const item = { id, kind: "workplace", createdAt: "2026-12-06T00:00:00Z" };
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      if (init.method === "GET") return jsonResponse(200, { items: [item], max: 5 });
      if (init.method === "POST") return jsonResponse(201, { item });
      return jsonResponse(200, { ok: true });
    });
    const client = createApiClient({
      baseUrl: "https://sakini.example",
      getAccessToken: async () => "token-123",
      fetch: fetchMock as unknown as typeof fetch,
    });

    await expect(client.acquaintances.list()).resolves.toEqual({ items: [item], max: 5 });
    await expect(
      client.acquaintances.add({ kind: "workplace", name: "株式会社サキニ" }),
    ).resolves.toEqual({ item });
    await expect(client.acquaintances.remove(id)).resolves.toEqual({ ok: true });

    const calls = (fetchMock.mock.calls as unknown as [string, RequestInit][]).map(
      ([url, init]) => [init.method, url.replace("https://sakini.example", ""), init.body ?? null],
    );
    expect(calls).toEqual([
      ["GET", "/api/acquaintances", null],
      ["POST", "/api/acquaintances", JSON.stringify({ kind: "workplace", name: "株式会社サキニ" })],
      ["DELETE", `/api/acquaintances/${id}`, null],
    ]);
  });

  it("AIとの会話：パスとメソッド（設計判断 190）", async () => {
    const proposalId = "6f1d0e0a-1111-4222-8333-944455556666";
    const usage = { turnsToday: 1, turnsPerDay: 10, peopleToday: 1, peoplePerDay: 3 };
    const turn = {
      id: 7,
      question: "休日は何をしていますか？",
      answer: "カフェ巡りが好きです。",
      createdAt: "2026-12-04T10:00:00Z",
      answeredAt: "2026-12-04T10:00:03Z",
    };
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      if (init.method === "GET") {
        return jsonResponse(200, {
          talk: { enabled: true, available: true, enjoyed: false, turns: [turn], usage },
          received: [],
        });
      }
      if (init.method === "POST") return jsonResponse(200, { turn, usage });
      return jsonResponse(200, { enjoyed: true });
    });
    const client = createApiClient({
      baseUrl: "https://sakini.example",
      getAccessToken: async () => "token-123",
      fetch: fetchMock as unknown as typeof fetch,
    });

    await expect(client.aiChat.get(proposalId)).resolves.toMatchObject({
      talk: { turns: [turn], usage },
    });
    await expect(
      client.aiChat.send(proposalId, { question: "休日は何をしていますか？" }),
    ).resolves.toEqual({ turn, usage });
    await expect(client.aiChat.setEnjoyed(proposalId, { enjoyed: true })).resolves.toEqual({
      enjoyed: true,
    });

    const calls = (fetchMock.mock.calls as unknown as [string, RequestInit][]).map(
      ([url, init]) => [init.method, url.replace("https://sakini.example", ""), init.body ?? null],
    );
    expect(calls).toEqual([
      ["GET", `/api/proposals/${proposalId}/ai-chat`, null],
      [
        "POST",
        `/api/proposals/${proposalId}/ai-chat`,
        JSON.stringify({ question: "休日は何をしていますか？" }),
      ],
      ["PUT", `/api/proposals/${proposalId}/ai-chat/enjoyed`, JSON.stringify({ enjoyed: true })],
    ]);
  });

  it("API のエラー形式を ApiError にする", async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse(400, {
        error: {
          code: "validation_error",
          message: "入力内容を確認してください。",
          details: { prefecture: "選んでください" },
        },
      }),
    );
    const client = createApiClient({ fetch: fetchMock as unknown as typeof fetch });

    const error = await client.setArea({ prefecture: "13" }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).code).toBe("validation_error");
    expect((error as ApiError).details).toEqual({ prefecture: "選んでください" });
  });

  it("想定外の応答は status から分類する", async () => {
    const fetchMock = vi.fn(async () => new Response("Too Many Requests", { status: 429 }));
    const client = createApiClient({ fetch: fetchMock as unknown as typeof fetch });
    const error = (await client.generateAgent().catch((e: unknown) => e)) as ApiError;
    expect(error.code).toBe("rate_limited");
  });
});
