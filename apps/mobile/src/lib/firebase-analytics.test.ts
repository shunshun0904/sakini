import {
  getAnalytics,
  logScreenView,
  setAnalyticsCollectionEnabled,
} from "@react-native-firebase/analytics";
import { startAnalytics } from "./firebase-analytics";

jest.mock("@react-native-firebase/analytics", () => ({
  getAnalytics: jest.fn(() => ({ id: "analytics" })),
  logScreenView: jest.fn(async () => undefined),
  setAnalyticsCollectionEnabled: jest.fn(async () => undefined),
}));

const mockedGetAnalytics = jest.mocked(getAnalytics);
const mockedSetEnabled = jest.mocked(setAnalyticsCollectionEnabled);
const mockedLogScreenView = jest.mocked(logScreenView);

describe("Google アナリティクス for Firebase につなぐ（設計判断 134）", () => {
  beforeEach(() => jest.clearAllMocks());

  it("Firebase の設定ファイルのないビルド（Expo Go を含む）では、Firebase に触らない", () => {
    expect(startAnalytics({ firebaseAnalytics: false }, false)).toBeNull();
    expect(startAnalytics(undefined, false)).toBeNull();
    expect(mockedGetAnalytics).not.toHaveBeenCalled();
    expect(mockedSetEnabled).not.toHaveBeenCalled();
  });

  it("公開用のビルドでは収集を始め、画面の名前だけを送る", async () => {
    const client = startAnalytics({ firebaseAnalytics: true }, false);
    expect(mockedSetEnabled).toHaveBeenCalledWith({ id: "analytics" }, true);
    await client?.logScreenView("/messages/[matchId]");
    expect(mockedLogScreenView).toHaveBeenCalledWith(
      { id: "analytics" },
      { screen_name: "/messages/[matchId]", screen_class: "/messages/[matchId]" },
    );
  });

  it("開発用のビルドでは、前に始めた収集も止め、何も送らない", () => {
    expect(startAnalytics({ firebaseAnalytics: true }, true)).toBeNull();
    expect(mockedSetEnabled).toHaveBeenCalledWith({ id: "analytics" }, false);
  });

  it("Firebase が始まっていなくても、アプリは止めない", () => {
    mockedGetAnalytics.mockImplementationOnce(() => {
      throw new Error("No Firebase App '[DEFAULT]' has been created");
    });
    expect(startAnalytics({ firebaseAnalytics: true }, false)).toBeNull();
  });
});
