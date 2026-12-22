import { readFileSync } from "node:fs";
import path from "node:path";
import { runInNewContext } from "node:vm";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * 通知を受け取るサービスワーカー（public/sw.js。設計判断 252）。本物のファイルを読み込み、
 * ブラウザの側（self）だけを偽物にする
 */
const SOURCE = readFileSync(path.resolve(import.meta.dirname, "../../public/sw.js"), "utf8");
const ORIGIN = "https://sakini.example.jp";

type Handler = (event: Record<string, unknown>) => void;
const handlers = new Map<string, Handler>();
const showNotification = vi.fn(async () => undefined);
const openWindow = vi.fn(async () => undefined);
const matchAll = vi.fn(async (): Promise<unknown[]> => []);

async function dispatch(type: string, event: Record<string, unknown>) {
  let done: unknown;
  handlers.get(type)!({ ...event, waitUntil: (promise: unknown) => (done = promise) });
  await done;
}

const push = (text: string | null) =>
  dispatch("push", { data: text === null ? null : { json: () => JSON.parse(text) as unknown } });

const click = async (url: unknown) => {
  const close = vi.fn();
  await dispatch("notificationclick", { notification: { close, data: { url } } });
  expect(close).toHaveBeenCalled();
};

describe("サービスワーカー（設計判断 252）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    matchAll.mockResolvedValue([]);
    handlers.clear();
    runInNewContext(SOURCE, {
      URL,
      self: {
        location: { origin: ORIGIN },
        addEventListener: (type: string, handler: Handler) => handlers.set(type, handler),
        registration: { showNotification },
        clients: { matchAll, openWindow, claim: vi.fn() },
        skipWaiting: vi.fn(),
      },
    });
  });

  it("届いた通知を出す", async () => {
    await push(
      JSON.stringify({ title: "かなたさんからメッセージ", body: "本文", url: "/messages/1" }),
    );
    expect(showNotification).toHaveBeenCalledWith("かなたさんからメッセージ", {
      body: "本文",
      icon: "/icons/sakini-192.png",
      data: { url: `${ORIGIN}/messages/1` },
    });
  });

  it.each([null, "読めない中身", "null", "{}"])(
    "中身が読めなくても、必ず通知を出す（出さないと Safari が許可を取り消す）：%s",
    async (text) => {
      await push(text);
      expect(showNotification).toHaveBeenCalledWith(
        "Sakini",
        expect.objectContaining({
          body: "新しいお知らせがあります。",
          data: { url: `${ORIGIN}/home` },
        }),
      );
    },
  );

  it("押すと、開いている画面をその行き先へ動かす。なければ新しく開く", async () => {
    await click(`${ORIGIN}/messages/1`);
    expect(openWindow).toHaveBeenCalledWith(`${ORIGIN}/messages/1`);

    openWindow.mockClear();
    const open = { focus: vi.fn(async () => undefined), navigate: vi.fn(async () => undefined) };
    matchAll.mockResolvedValue([open]);
    await click(`${ORIGIN}/messages/2`);
    expect(open.navigate).toHaveBeenCalledWith(`${ORIGIN}/messages/2`);
    expect(openWindow).not.toHaveBeenCalled();

    open.navigate.mockRejectedValue(new Error("動かせない"));
    await click(`${ORIGIN}/messages/3`);
    expect(openWindow).toHaveBeenCalledWith(`${ORIGIN}/messages/3`);
  });

  it.each(["https://example.com/", "//example.com/a", "javascript:alert(1)", undefined])(
    "このサイトの外は開かない：%s",
    async (url) => {
      await click(url);
      expect(openWindow).toHaveBeenCalledWith(`${ORIGIN}/home`);
    },
  );
});
