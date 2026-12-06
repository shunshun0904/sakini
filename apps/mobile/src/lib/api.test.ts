import { createAppApi } from "./api";

const config = {
  supabaseUrl: "https://abcdefgh.supabase.co",
  supabasePublishableKey: "sb_publishable_xxx",
  webUrl: "https://sakini.example.jp",
  captchaEnabled: false,
  googleAuthEnabled: false,
  lineAuthEnabled: false,
  xAuthEnabled: false,
  facebookAuthEnabled: false,
  appleAuthEnabled: false,
};

function sessionSource(token: string | null) {
  return {
    auth: {
      getSession: async () => ({
        data: { session: token ? { access_token: token } : null },
      }),
    },
  };
}

describe("createAppApi", () => {
  it("Web の URL に、Supabase のアクセストークンを Bearer で付けて送る（Cookie は送らない）", async () => {
    const fetchMock = jest.fn(
      async (_input: string | URL | Request, _init?: RequestInit) =>
        new Response(
          JSON.stringify({
            emailNotifications: false,
            pushNotifications: true,
            discoverable: true,
            researchParticipation: true,
            aiChatOpen: true,
            autoMatching: false,
            status: "active",
          }),
          { status: 200 },
        ),
    );
    const api = createAppApi(config, sessionSource("token-123"), fetchMock as typeof fetch);

    const result = await api.updateSettings({ emailNotifications: false });

    expect(result).toEqual({
      emailNotifications: false,
      pushNotifications: true,
      discoverable: true,
      researchParticipation: true,
      aiChatOpen: true,
      autoMatching: false,
      status: "active",
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://sakini.example.jp/api/settings");
    expect(init?.method).toBe("PATCH");
    expect((init?.headers as Record<string, string>).Authorization).toBe("Bearer token-123");
    expect(init?.credentials).toBe("omit");
  });

  it("前の版のサーバーが毎晩の自動のAIマッチングを返さなくても、オン（既定）として読む（設計判断 197）", async () => {
    const fetchMock = jest.fn(
      async () =>
        new Response(
          JSON.stringify({
            emailNotifications: true,
            pushNotifications: true,
            discoverable: true,
            researchParticipation: true,
            aiChatOpen: true,
            status: "active",
          }),
          { status: 200 },
        ),
    );
    const api = createAppApi(config, sessionSource("token-123"), fetchMock as typeof fetch);
    const result = await api.updateSettings({ discoverable: true });
    expect(result.autoMatching).toBe(true);
  });

  it("有料会員の申し込みとお支払いの管理（Stripe）は持たない（設計判断 70）", () => {
    const api = createAppApi(config, sessionSource("token-123"));
    expect("billing" in api).toBe(false);
    expect(typeof api.updateSettings).toBe("function");
    expect(typeof api.deleteAccount).toBe("function");
  });

  it("ログインしていなければ Authorization を付けない", async () => {
    const fetchMock = jest.fn(
      async (_input: string | URL | Request, _init?: RequestInit) =>
        new Response(
          JSON.stringify({ error: { code: "unauthorized", message: "ログインしてください" } }),
          {
            status: 401,
          },
        ),
    );
    const api = createAppApi(config, sessionSource(null), fetchMock as typeof fetch);

    await expect(api.updateSettings({ emailNotifications: true })).rejects.toMatchObject({
      code: "unauthorized",
      status: 401,
    });
    const [, init] = fetchMock.mock.calls[0]!;
    expect((init?.headers as Record<string, string>).Authorization).toBeUndefined();
  });
});
