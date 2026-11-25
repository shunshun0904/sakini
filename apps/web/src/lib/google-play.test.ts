import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { ANDROID_PUBLISHER_SCOPE, GooglePlayClient, GooglePlayError, serviceAccountAuth } =
  await import("./google-play");

type Call = { url: string; init: RequestInit };

function client(respond: (call: Call) => Response) {
  const calls: Call[] = [];
  const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
    const call = { url: String(url), init: init ?? {} };
    calls.push(call);
    return respond(call);
  }) as typeof fetch;
  const auth = { getAccessToken: async () => ({ token: "access-token" }) };
  return {
    play: new GooglePlayClient("jp.example.sakini", "sakini_membership", auth, fetchImpl),
    calls,
  };
}

/** 呼び出しが1回だけだったことを確かめて、その呼び出しを返す */
function only(calls: Call[]): Call {
  expect(calls).toHaveLength(1);
  return calls[0] as Call;
}

const BASE =
  "https://androidpublisher.googleapis.com/androidpublisher/v3/applications/jp.example.sakini";

describe("Google Play Developer API（設計判断 106）", () => {
  it("定期購入の状態を subscriptionsv2.get で読む", async () => {
    const purchase = { subscriptionState: "SUBSCRIPTION_STATE_ACTIVE", lineItems: [] };
    const { play, calls } = client(() => Response.json(purchase));

    await expect(play.getSubscription("tok.en-1")).resolves.toEqual(purchase);

    const call = only(calls);
    expect(call.url).toBe(`${BASE}/purchases/subscriptionsv2/tokens/tok.en-1`);
    expect(call.init.method).toBe("GET");
    expect(new Headers(call.init.headers).get("authorization")).toBe("Bearer access-token");
  });

  it("正しくない・見つからない購入トークンは null、ほかの失敗は例外", async () => {
    for (const status of [400, 404, 410]) {
      const { play } = client(() => new Response("{}", { status }));
      await expect(play.getSubscription("bad")).resolves.toBeNull();
    }
    const { play } = client(() => new Response("{}", { status: 503 }));
    await expect(play.getSubscription("tok")).rejects.toBeInstanceOf(GooglePlayError);
  });

  it("承認は purchases.subscriptions.acknowledge に、設定の商品の ID で送る", async () => {
    const { play, calls } = client(() => new Response(null, { status: 204 }));

    await play.acknowledge("tok-1");

    const call = only(calls);
    expect(call.url).toBe(
      `${BASE}/purchases/subscriptions/sakini_membership/tokens/tok-1:acknowledge`,
    );
    expect(call.init.method).toBe("POST");
    expect(call.init.body).toBe("{}");
    const failing = client(() => new Response("{}", { status: 500 }));
    await expect(failing.play.acknowledge("tok-1")).rejects.toBeInstanceOf(GooglePlayError);
  });

  it("退会のときは、次の支払いを止める（もう見つからない購入は何もしない）", async () => {
    const { play, calls } = client(() => new Response("{}", { status: 200 }));

    await play.cancel("tok-1");

    const call = only(calls);
    expect(call.url).toBe(`${BASE}/purchases/subscriptionsv2/tokens/tok-1:cancel`);
    expect(JSON.parse(String(call.init.body))).toEqual({
      cancellationContext: { cancellationType: "DEVELOPER_REQUESTED_STOP_PAYMENTS" },
    });
    await expect(client(() => new Response("{}", { status: 410 })).play.cancel("t")).resolves.toBe(
      undefined,
    );
    await expect(
      client(() => new Response("{}", { status: 500 })).play.cancel("t"),
    ).rejects.toBeInstanceOf(GooglePlayError);
  });

  it("サービスアカウントの鍵（JSON）から認証を作る。形が違えば null", () => {
    const auth = serviceAccountAuth(
      JSON.stringify({ client_email: "play@example.iam.gserviceaccount.com", private_key: "k" }),
    );
    expect(auth?.email).toBe("play@example.iam.gserviceaccount.com");
    expect(auth?.scopes).toEqual([ANDROID_PUBLISHER_SCOPE]);
    expect(serviceAccountAuth("not json")).toBeNull();
    expect(serviceAccountAuth(JSON.stringify({ client_email: "x" }))).toBeNull();
  });
});
