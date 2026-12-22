import { describe, expect, it, vi } from "vitest";
import {
  PHOTO_URL_REUSE_SECONDS,
  PHOTO_URL_SECONDS,
  createSignedUrlCache,
  type UrlSigner,
} from "./signed-urls";

/** 呼ばれるたびに違うURLを返す（本物と同じ） */
function signer() {
  let n = 0;
  return vi.fn<UrlSigner>(async (paths) => {
    n += 1;
    return new Map(paths.map((path) => [path, `https://example.test/${path}?token=${n}`]));
  });
}

describe("写真の署名付きURLの使い回し", () => {
  it("数分の間は同じURLを返し、ないものだけを新しく作る", async () => {
    let now = 0;
    const sign = createSignedUrlCache(() => now);
    const make = signer();
    const first = await sign(["a", "a", "b"], make);
    now = (PHOTO_URL_REUSE_SECONDS - 1) * 1000;
    const second = await sign(["a", "c"], make);
    expect(second.get("a")).toBe(first.get("a"));
    expect(make.mock.calls.map(([paths]) => paths)).toEqual([["a", "b"], ["c"]]);
  });

  it("使い回す時間を過ぎたら作り直す（渡した後も、期限まで十分に残る）", async () => {
    let now = 0;
    const sign = createSignedUrlCache(() => now);
    const make = signer();
    const first = await sign(["a"], make);
    now = PHOTO_URL_REUSE_SECONDS * 1000;
    expect((await sign(["a"], make)).get("a")).not.toBe(first.get("a"));
    expect(PHOTO_URL_SECONDS - PHOTO_URL_REUSE_SECONDS).toBeGreaterThanOrEqual(300);
  });

  it("作れなかったものは覚えず、次にまた作る", async () => {
    const sign = createSignedUrlCache(() => 0);
    expect((await sign(["a"], async () => new Map())).size).toBe(0);
    expect((await sign(["a"], signer())).size).toBe(1);
  });

  it("頼まれたパスのURLだけを返す（ほかの人の写真のURLは混ざらない）", async () => {
    const sign = createSignedUrlCache(() => 0);
    const make = signer();
    await sign(["someone-else"], make);
    expect([...(await sign(["mine"], make)).keys()]).toEqual(["mine"]);
  });
});
