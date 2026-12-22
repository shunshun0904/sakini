import { createPublicKey, verify } from "node:crypto";
import { webPushToken } from "@sakini/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { encryptPayload, sendWebPush, vapidAuthorization, vapidPublicKey } =
  await import("./web-push");

// RFC 8291 の付録 A の例（公開されている試験用の値）
const RFC = {
  plaintext: "When I grow up, I want to be a watermelon",
  senderPrivate: "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw",
  senderPublic:
    "BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8",
  p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
  auth: "BTBZMqHH6r4Tts7J_aSIgg",
  salt: "DGv6ra1nlYgDCS1FRnbzlw",
  body: "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
};
const ENDPOINT = "https://web.push.apple.com/QExample";
const TOKEN = webPushToken({ endpoint: ENDPOINT, p256dh: RFC.p256dh, auth: RFC.auth });
const OPTIONS = { privateKey: RFC.senderPrivate, subject: "https://example.com" };
const message = (to: string) => ({ to, title: "題", body: "本文", url: "/home" });

describe("通知の暗号化と署名（設計判断 252）", () => {
  it("RFC 8291 の例と同じ形になる", () => {
    expect(vapidPublicKey(RFC.senderPrivate)).toBe(RFC.senderPublic);
    expect(
      encryptPayload(RFC.plaintext, RFC, {
        salt: Buffer.from(RFC.salt, "base64url"),
        privateKey: RFC.senderPrivate,
      }).toString("base64url"),
    ).toBe(RFC.body);
  });

  it("署名は送り先と期限と連絡先を含み、公開鍵で確かめられる", () => {
    const now = Date.UTC(2026, 11, 22);
    const header = vapidAuthorization(ENDPOINT, OPTIONS, now);
    const [, unsigned, signature, key] =
      /^vapid t=([\w-]+\.[\w-]+)\.([\w-]+), k=([\w-]+)$/.exec(header) ?? [];
    expect(key).toBe(RFC.senderPublic);
    const [, claims] = unsigned!.split(".");
    expect(JSON.parse(Buffer.from(claims!, "base64url").toString())).toEqual({
      aud: "https://web.push.apple.com",
      exp: now / 1000 + 12 * 60 * 60,
      sub: "https://example.com",
    });
    const point = Buffer.from(key!, "base64url");
    const publicKey = createPublicKey({
      format: "jwk",
      key: {
        kty: "EC",
        crv: "P-256",
        x: point.subarray(1, 33).toString("base64url"),
        y: point.subarray(33).toString("base64url"),
      },
    });
    expect(
      verify(
        "sha256",
        Buffer.from(unsigned!),
        { key: publicKey, dsaEncoding: "ieee-p1363" },
        Buffer.from(signature!, "base64url"),
      ),
    ).toBe(true);
  });

  it("長さの違う鍵は使わない", () => {
    expect(() => vapidPublicKey("abc")).toThrow("VAPID_PRIVATE_KEY");
  });
});

describe("sendWebPush", () => {
  beforeEach(() => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    return () => warn.mockRestore();
  });

  it("送り先へ、中身を読めない形で送る。転送先へは送らない", async () => {
    const calls: [string, RequestInit][] = [];
    const fetchImpl = (async (url: string, init: RequestInit) => {
      calls.push([url, init]);
      return new Response(null, { status: 201 });
    }) as unknown as typeof fetch;
    await expect(sendWebPush([message(TOKEN)], { ...OPTIONS, fetch: fetchImpl })).resolves.toEqual({
      sent: 1,
      failed: 0,
      unregistered: [],
    });
    const [url, init] = calls[0]!;
    expect(url).toBe(ENDPOINT);
    expect(init.redirect).toBe("error");
    expect(init.headers).toMatchObject({ "Content-Encoding": "aes128gcm", TTL: "86400" });
    expect(Buffer.from(init.body as Uint8Array).includes(Buffer.from("本文"))).toBe(false);
  });

  it.each([404, 410])("期限の切れた宛先（%i）は、消す宛先として返す", async (status) => {
    const fetchImpl = (async () => new Response(null, { status })) as typeof fetch;
    await expect(sendWebPush([message(TOKEN)], { ...OPTIONS, fetch: fetchImpl })).resolves.toEqual({
      sent: 0,
      failed: 1,
      unregistered: [TOKEN],
    });
  });

  it("Apple のほかの送り先へは送らない。失敗しても例外にせず、宛先をログに出さない", async () => {
    const fetchImpl = vi.fn(async () => new Response(null, { status: 403 }));
    const other = TOKEN.replace("web.push.apple.com", "push.example.com");
    await expect(
      sendWebPush([message(other), message(TOKEN)], {
        ...OPTIONS,
        fetch: fetchImpl as unknown as typeof fetch,
      }),
    ).resolves.toEqual({ sent: 0, failed: 2, unregistered: [] });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(vi.mocked(console.warn).mock.calls)).not.toContain("QExample");
  });
});
