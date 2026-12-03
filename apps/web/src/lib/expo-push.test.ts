import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { EXPO_SEND_URL, sendExpoPush } = await import("./expo-push");

type Call = { url: string; init: RequestInit };

function fakeFetch(respond: (call: Call) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
    const call = { url: String(url), init: init ?? {} };
    calls.push(call);
    return respond(call);
  }) as typeof fetch;
  return { fetchImpl, calls };
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const URL_PATH = "/messages/3a7c0001-0000-0000-0000-000000000001";

function message(to: string) {
  return {
    to,
    title: "かなたさんからメッセージ",
    body: "新しいメッセージが届いています（未読 1件）。",
    url: URL_PATH,
  };
}

/** 送った件数と同じ数の「受け付けた」の返事 */
function accepted(call: Call): Response {
  const sent = JSON.parse(String(call.init.body)) as unknown[];
  return json(200, { data: sent.map((_, i) => ({ status: "ok", id: `ticket-${i}` })) });
}

describe("sendExpoPush（設計判断 102・178）", () => {
  let warn: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    return () => warn.mockRestore();
  });

  it("ワーカーと同じ形で Expo へ送り、受け付けられた数を返す", async () => {
    const { fetchImpl, calls } = fakeFetch(accepted);
    const result = await sendExpoPush([message("ExponentPushToken[aaaa]")], { fetch: fetchImpl });

    expect(result).toEqual({ sent: 1, failed: 0, unregistered: [] });
    expect(calls).toHaveLength(1);
    const call = calls[0] as Call;
    expect(call.url).toBe(EXPO_SEND_URL);
    expect(call.init.method).toBe("POST");
    expect(call.init.signal).toBeInstanceOf(AbortSignal);
    const headers = call.init.headers as Record<string, string>;
    expect(headers["Content-Type"]).toBe("application/json");
    // アクセストークンがなければ付けない
    expect(headers.Authorization).toBeUndefined();
    expect(JSON.parse(String(call.init.body))).toEqual([
      {
        to: "ExponentPushToken[aaaa]",
        title: "かなたさんからメッセージ",
        body: "新しいメッセージが届いています（未読 1件）。",
        data: { url: URL_PATH },
        sound: "default",
        priority: "high",
        channelId: "default",
      },
    ]);
  });

  it("アクセストークンがあれば Bearer で付ける", async () => {
    const { fetchImpl, calls } = fakeFetch(accepted);
    await sendExpoPush([message("ExponentPushToken[aaaa]")], {
      fetch: fetchImpl,
      accessToken: "expo-token",
    });
    const headers = (calls[0] as Call).init.headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer expo-token");
  });

  it("100件ずつに分けて送る", async () => {
    const { fetchImpl, calls } = fakeFetch(accepted);
    const messages = Array.from({ length: 250 }, (_, i) => message(`ExponentPushToken[${i}]`));
    const result = await sendExpoPush(messages, { fetch: fetchImpl });

    expect(calls.map((call) => (JSON.parse(String(call.init.body)) as unknown[]).length)).toEqual([
      100, 100, 50,
    ]);
    expect(result).toEqual({ sent: 250, failed: 0, unregistered: [] });
  });

  it("届かなくなった宛先（DeviceNotRegistered）を返し、ほかの失敗は数だけにする（宛先はログに出さない）", async () => {
    const { fetchImpl } = fakeFetch(() =>
      json(200, {
        data: [
          { status: "ok", id: "ticket-0" },
          { status: "error", details: { error: "DeviceNotRegistered" } },
          { status: "error", details: { error: "MessageRateExceeded" } },
        ],
      }),
    );
    const result = await sendExpoPush(
      [
        message("ExponentPushToken[aaaa]"),
        message("ExponentPushToken[bbbb]"),
        message("ExponentPushToken[cccc]"),
      ],
      { fetch: fetchImpl },
    );

    expect(result).toEqual({ sent: 1, failed: 2, unregistered: ["ExponentPushToken[bbbb]"] });
    expect(JSON.stringify(warn.mock.calls)).not.toContain("ExponentPushToken");
  });

  it("Expo が受け付けなかった・つながらなかったときは、その分を送れなかった数にする（例外にしない）", async () => {
    const one = [message("ExponentPushToken[aaaa]")];
    const failed = { sent: 0, failed: 1, unregistered: [] };

    const serverError = fakeFetch(() => new Response("error", { status: 500 }));
    await expect(sendExpoPush(one, { fetch: serverError.fetchImpl })).resolves.toEqual(failed);

    const rejected = fakeFetch(() =>
      json(200, { errors: [{ code: "PUSH_TOO_MANY_EXPERIENCE_IDS", message: "x" }] }),
    );
    await expect(sendExpoPush(one, { fetch: rejected.fetchImpl })).resolves.toEqual(failed);

    const noTickets = fakeFetch(() => json(200, {}));
    await expect(sendExpoPush(one, { fetch: noTickets.fetchImpl })).resolves.toEqual(failed);

    const offline = fakeFetch(() => {
      throw new TypeError("fetch failed");
    });
    await expect(sendExpoPush(one, { fetch: offline.fetchImpl })).resolves.toEqual(failed);
  });

  it("送るものがなければ、呼ばない", async () => {
    const { fetchImpl, calls } = fakeFetch(accepted);
    await expect(sendExpoPush([], { fetch: fetchImpl })).resolves.toEqual({
      sent: 0,
      failed: 0,
      unregistered: [],
    });
    expect(calls).toHaveLength(0);
  });
});
