import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CAPTCHA_TIMEOUT_MS,
  CaptchaError,
  CaptchaWaiter,
  type CaptchaWaitStatus,
} from "./captcha-waiter";

function setup() {
  const statuses: CaptchaWaitStatus[] = [];
  const onReload = vi.fn();
  const waiter = new CaptchaWaiter({ onStatus: (status) => statuses.push(status), onReload });
  const last = () => statuses.at(-1);
  return { waiter, statuses, onReload, last };
}

/** 約束（Promise）が決着したかを、すぐに確かめる */
async function settled<T>(promise: Promise<T>) {
  let outcome: { value: T } | { error: unknown } | null = null;
  promise.then(
    (value) => (outcome = { value }),
    (error: unknown) => (outcome = { error }),
  );
  await Promise.resolve();
  await Promise.resolve();
  return outcome as { value: T } | { error: unknown } | null;
}

describe("ロボットによる操作でないことの確認のトークンを、送るときに受け取る（設計判断 225）", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("トークンが届いていれば、待たずに渡す。一度だけ使えるので、渡したら手元から消す", async () => {
    const { waiter, statuses } = setup();
    waiter.receive("token-1");
    await expect(waiter.request()).resolves.toBe("token-1");
    expect(statuses).toEqual([]);
    // 2回目は新しいトークンを待つ
    const second = waiter.request();
    expect(await settled(second)).toBeNull();
    waiter.receive("token-2");
    await expect(second).resolves.toBe("token-2");
  });

  it("押したときにまだなら「確かめています」にして待ち、届いたらそのまま渡す", async () => {
    const { waiter, statuses, onReload } = setup();
    const pending = waiter.request();
    expect(statuses).toEqual(["waiting"]);
    expect(await settled(pending)).toBeNull();
    waiter.receive("token-1");
    await expect(pending).resolves.toBe("token-1");
    expect(statuses).toEqual(["waiting", "idle"]);
    expect(onReload).not.toHaveBeenCalled();
  });

  it("トークンが切れても待ち続け、取り直したトークンを渡す", async () => {
    const { waiter } = setup();
    waiter.receive("old");
    waiter.receive(null);
    const pending = waiter.request();
    expect(await settled(pending)).toBeNull();
    waiter.receive("new");
    await expect(pending).resolves.toBe("new");
  });

  it("時間内に届かなければ、時間切れとして終える。あとから届いたら、次に押したときに使う", async () => {
    const { waiter, last, onReload } = setup();
    const pending = waiter.request();
    vi.advanceTimersByTime(CAPTCHA_TIMEOUT_MS - 1);
    expect(await settled(pending)).toBeNull();
    vi.advanceTimersByTime(1);
    await expect(pending).rejects.toEqual(new CaptchaError("timeout"));
    expect(last()).toBe("failed");
    // 遅れて届いたトークンで、失敗の知らせを消す（部品は置き直さない）
    waiter.receive("late");
    expect(last()).toBe("idle");
    await expect(waiter.request()).resolves.toBe("late");
    expect(onReload).not.toHaveBeenCalled();
  });

  it("部品を読み込めない・確かめに失敗したら、待ちを終えて知らせる", async () => {
    const { waiter, last } = setup();
    const pending = waiter.request();
    waiter.error();
    await expect(pending).rejects.toMatchObject({ reason: "error" });
    expect(last()).toBe("failed");
    // 時間切れの数えは止まっている
    vi.advanceTimersByTime(CAPTCHA_TIMEOUT_MS);
    expect(last()).toBe("failed");
  });

  it("押す前に失敗していたら、押したときに部品を置き直して確かめ直す", async () => {
    const { waiter, last, onReload } = setup();
    waiter.error();
    expect(last()).toBe("failed");
    const pending = waiter.request();
    expect(onReload).toHaveBeenCalledTimes(1);
    expect(last()).toBe("waiting");
    waiter.receive("token-1");
    await expect(pending).resolves.toBe("token-1");
  });

  it("「もう一度確かめる」と送ったあとは、手元のトークンを捨てて部品を置き直す", async () => {
    const { waiter, last, onReload } = setup();
    waiter.error();
    waiter.reload();
    expect(onReload).toHaveBeenCalledTimes(1);
    expect(last()).toBe("idle");
    waiter.receive("token-1");
    waiter.reload();
    expect(onReload).toHaveBeenCalledTimes(2);
    const pending = waiter.request();
    expect(await settled(pending)).toBeNull();
    waiter.receive("token-2");
    await expect(pending).resolves.toBe("token-2");
  });

  it("待っている間に置き直しても、待ち続ける", async () => {
    const { waiter, last } = setup();
    const pending = waiter.request();
    waiter.reload();
    expect(last()).toBe("waiting");
    waiter.receive("token-1");
    await expect(pending).resolves.toBe("token-1");
  });

  it("続けて押したら、前の待ちをやめて、あとの方に渡す", async () => {
    const { waiter } = setup();
    const first = waiter.request();
    const second = waiter.request();
    await expect(first).rejects.toMatchObject({ reason: "superseded" });
    waiter.receive("token-1");
    await expect(second).resolves.toBe("token-1");
  });

  it("画面を離れたら、時間切れの数えを止める", async () => {
    const { waiter, statuses } = setup();
    const pending = waiter.request();
    waiter.dispose();
    vi.advanceTimersByTime(CAPTCHA_TIMEOUT_MS);
    expect(await settled(pending)).toBeNull();
    expect(statuses).toEqual(["waiting"]);
  });
});
