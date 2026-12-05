import {
  getAnalytics,
  logEvent,
  logScreenView,
  setAnalyticsCollectionEnabled,
} from "@react-native-firebase/analytics";
import { startAnalytics } from "./firebase-analytics";

jest.mock("@react-native-firebase/analytics", () => ({
  getAnalytics: jest.fn(() => ({ id: "analytics" })),
  logEvent: jest.fn(async () => undefined),
  logScreenView: jest.fn(async () => undefined),
  setAnalyticsCollectionEnabled: jest.fn(async () => undefined),
}));

const mockedGetAnalytics = jest.mocked(getAnalytics);
const mockedSetEnabled = jest.mocked(setAnalyticsCollectionEnabled);
const mockedLogScreenView = jest.mocked(logScreenView);
const mockedLogEvent = jest.mocked(logEvent);

/** 公開用の Android のビルド */
const release = { platform: "android", inExpoGo: false, dev: false };

describe("Google アナリティクス for Firebase につなぐ（設計判断 134・200）", () => {
  beforeEach(() => jest.clearAllMocks());

  it("Expo Go と Web では、Firebase に触らない", () => {
    expect(startAnalytics({ ...release, inExpoGo: true })).toBeNull();
    expect(startAnalytics({ ...release, platform: "web" })).toBeNull();
    expect(mockedGetAnalytics).not.toHaveBeenCalled();
    expect(mockedSetEnabled).not.toHaveBeenCalled();
  });

  it("Firebase の設定ファイルのないビルド（Firebase が始まっていない）では、何も送らず、アプリも止めない", () => {
    mockedGetAnalytics.mockImplementationOnce(() => {
      throw new Error(
        "No Firebase App '[DEFAULT]' has been created - call firebase.initializeApp()",
      );
    });
    expect(startAnalytics(release)).toBeNull();
    expect(mockedSetEnabled).not.toHaveBeenCalled();
  });

  it("公開用のビルドでは収集を始め、画面の名前だけを送る", async () => {
    const client = startAnalytics(release);
    expect(mockedSetEnabled).toHaveBeenCalledWith({ id: "analytics" }, true);
    await client?.logScreenView("/messages/[matchId]");
    expect(mockedLogScreenView).toHaveBeenCalledWith(
      { id: "analytics" },
      { screen_name: "/messages/[matchId]", screen_class: "/messages/[matchId]" },
    );
  });

  it("質問票は、何問目と段の名前だけを送る（Web の GA4 と同じイベント。設計判断 136）", async () => {
    const client = startAnalytics(release);
    await client?.logQuestionnaireQuestion(12, "preferences");
    expect(mockedLogEvent).toHaveBeenCalledWith({ id: "analytics" }, "questionnaire_question", {
      question_number: 12,
      questionnaire_step: "preferences",
    });
  });

  it("開発用のビルドでは、前に始めた収集も止め、何も送らない", () => {
    expect(startAnalytics({ ...release, dev: true })).toBeNull();
    expect(mockedSetEnabled).toHaveBeenCalledWith({ id: "analytics" }, false);
  });
});
