import * as Notifications from "expo-notifications";
import {
  clearOpenChat,
  easProjectId,
  forgetPushToken,
  lastNotificationResponseHook,
  notificationPath,
  registerForPush,
  setOpenChat,
  shouldPresentNotification,
  showNotificationsInForeground,
  type PushDeps,
} from "./push";

jest.mock("expo-notifications", () => ({
  AndroidImportance: { DEFAULT: 5 },
  setNotificationChannelAsync: jest.fn(),
  getPermissionsAsync: jest.fn(),
  requestPermissionsAsync: jest.fn(),
  getExpoPushTokenAsync: jest.fn(),
  setNotificationHandler: jest.fn(),
  useLastNotificationResponse: jest.fn(),
}));

const TOKEN = "ExponentPushToken[abcdefghijklmnop]";

function deps(overrides: Partial<PushDeps> = {}): PushDeps & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    platform: "android",
    projectId: "eas-project",
    setChannel: async () => {
      calls.push("channel");
    },
    getPermissions: async () => {
      calls.push("getPermissions");
      return { granted: false, canAskAgain: true };
    },
    requestPermissions: async () => {
      calls.push("requestPermissions");
      return { granted: true };
    },
    getToken: async (projectId) => {
      calls.push(`token:${projectId}`);
      return TOKEN;
    },
    ...overrides,
  };
}

describe("registerForPush（設計判断 102）", () => {
  it("チャンネルを作り、許可を聞いてから、宛先をサーバーに登録する", async () => {
    const api = { registerPushToken: jest.fn(async () => ({ ok: true as const })) };
    const d = deps();
    await expect(registerForPush(api, d)).resolves.toBe("registered");
    expect(d.calls).toEqual([
      "channel",
      "getPermissions",
      "requestPermissions",
      "token:eas-project",
    ]);
    expect(api.registerPushToken).toHaveBeenCalledWith({ token: TOKEN, platform: "android" });
  });

  it("許可されなかったら登録しない（もう聞けないときは聞き直さない）", async () => {
    const api = { registerPushToken: jest.fn() };
    const denied = deps({ requestPermissions: async () => ({ granted: false }) });
    await expect(registerForPush(api, denied)).resolves.toBe("denied");
    const blocked = deps({ getPermissions: async () => ({ granted: false, canAskAgain: false }) });
    await expect(registerForPush(api, blocked)).resolves.toBe("denied");
    expect(blocked.calls).not.toContain("requestPermissions");
    expect(api.registerPushToken).not.toHaveBeenCalled();
  });

  it("EAS のプロジェクト ID がないビルドと、ほかの環境では何もしない", async () => {
    const api = { registerPushToken: jest.fn() };
    const noProject = deps({ projectId: null });
    await expect(registerForPush(api, noProject)).resolves.toBe("not_configured");
    expect(noProject.calls).toEqual([]);
    await expect(registerForPush(api, deps({ platform: "web" }))).resolves.toBe("unsupported");
    expect(api.registerPushToken).not.toHaveBeenCalled();
  });

  it("途中で失敗しても例外にしない", async () => {
    const api = {
      registerPushToken: jest.fn(async () => {
        throw new Error("offline");
      }),
    };
    await expect(registerForPush(api, deps())).resolves.toBe("failed");
  });
});

describe("forgetPushToken", () => {
  it("許可があれば、この端末の宛先を消す", async () => {
    const api = { unregisterPushToken: jest.fn(async () => ({ ok: true as const })) };
    await forgetPushToken(
      api,
      deps({ getPermissions: async () => ({ granted: true, canAskAgain: true }) }),
    );
    expect(api.unregisterPushToken).toHaveBeenCalledWith({ token: TOKEN });
  });

  it("許可がない・失敗したときは何もしない（ログアウトは続ける）", async () => {
    const api = {
      unregisterPushToken: jest.fn(async () => {
        throw new Error("offline");
      }),
    };
    await expect(forgetPushToken(api, deps())).resolves.toBeUndefined();
    expect(api.unregisterPushToken).not.toHaveBeenCalled();
    await expect(
      forgetPushToken(
        api,
        deps({ getPermissions: async () => ({ granted: true, canAskAgain: true }) }),
      ),
    ).resolves.toBeUndefined();
  });
});

describe("notificationPath", () => {
  it("お相手・メッセージの決まった形の行き先だけを開く", () => {
    const id = "3a7c0001-0000-0000-0000-000000000001";
    expect(notificationPath({ url: "/proposals" })).toBe("/proposals");
    expect(notificationPath({ url: `/messages/${id}` })).toBe(`/messages/${id}`);
    // ホームと登録の続きは、アプリではホームに出す（設計判断 244）
    expect(notificationPath({ url: "/home" })).toBe("/");
    expect(notificationPath({ url: "/onboarding" })).toBe("/");
    expect(notificationPath({ url: "/settings" })).toBeNull();
    expect(notificationPath({ url: "https://evil.example/" })).toBeNull();
    expect(notificationPath({ url: "/messages/../settings" })).toBeNull();
    expect(notificationPath(null)).toBeNull();
    expect(notificationPath({})).toBeNull();
  });
});

describe("アプリを開いている間に届いた通知（設計判断 178）", () => {
  const id = "3A7C0001-0000-0000-0000-000000000001";
  const other = "3a7c0002-0000-0000-0000-000000000002";

  afterEach(() => {
    clearOpenChat(id);
    clearOpenChat(other);
  });

  it("開いているチャットの新着は画面の上に出さず、ほかの通知は出す", () => {
    expect(shouldPresentNotification({ url: `/messages/${id}` })).toBe(true);
    setOpenChat(id);
    expect(shouldPresentNotification({ url: `/messages/${id.toLowerCase()}` })).toBe(false);
    expect(shouldPresentNotification({ url: `/messages/${other}` })).toBe(true);
    expect(shouldPresentNotification({ url: "/proposals" })).toBe(true);
    expect(shouldPresentNotification(null)).toBe(true);
  });

  it("チャットを離れたら、また出す（別のチャットを先に開いていたら、そちらは消さない）", () => {
    setOpenChat(id);
    clearOpenChat(id);
    expect(shouldPresentNotification({ url: `/messages/${id}` })).toBe(true);

    setOpenChat(id);
    setOpenChat(other);
    clearOpenChat(id);
    expect(shouldPresentNotification({ url: `/messages/${other}` })).toBe(false);
  });

  it("通知の受け取り方：開いているチャットの新着は、帯も一覧も音も出さない", async () => {
    showNotificationsInForeground("android");
    const handler = jest.mocked(Notifications.setNotificationHandler).mock.calls.at(-1)?.[0];
    const notification = (url: string) =>
      ({ request: { content: { data: { url } } } }) as unknown as Notifications.Notification;

    setOpenChat(id);
    await expect(handler?.handleNotification(notification(`/messages/${id}`))).resolves.toEqual({
      shouldShowBanner: false,
      shouldShowList: false,
      shouldPlaySound: false,
      shouldSetBadge: false,
    });
    await expect(handler?.handleNotification(notification("/proposals"))).resolves.toEqual({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
    });
  });
});

describe("easProjectId", () => {
  it("app.config の extra.eas.projectId を読む（なければ null）", () => {
    expect(easProjectId({ eas: { projectId: " abc " } })).toBe("abc");
    expect(easProjectId({ eas: {} })).toBeNull();
    expect(easProjectId(undefined)).toBeNull();
  });
});

describe("開いた通知を読むフック", () => {
  it("アプリでは expo-notifications のフック、開発用の Web ではいつも null（呼ぶと落ちるため）", () => {
    expect(lastNotificationResponseHook("android")).toBe(Notifications.useLastNotificationResponse);
    expect(lastNotificationResponseHook("ios")).toBe(Notifications.useLastNotificationResponse);
    expect(lastNotificationResponseHook("web")()).toBeNull();
  });
});
