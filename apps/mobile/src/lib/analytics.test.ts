import { renderHook } from "@testing-library/react-native";
import {
  screenNameOf,
  shouldCollectAnalytics,
  useScreenTracking,
  type AnalyticsClient,
} from "./analytics";

describe("アプリの利用状況の計測（設計判断 134）", () => {
  it("画面の名前は、ファイルの並びからグループを除いたもの（番号は入れない。Web とそろえる）", () => {
    expect(screenNameOf(["(tabs)"])).toBe("/home");
    expect(screenNameOf([])).toBe("/home");
    expect(screenNameOf(["(tabs)", "messages"])).toBe("/messages");
    expect(screenNameOf(["messages", "[matchId]"])).toBe("/messages/[matchId]");
    expect(screenNameOf(["proposals", "[id]"])).toBe("/proposals/[id]");
    expect(screenNameOf(["invite", "[code]"])).toBe("/invite/[code]");
    expect(screenNameOf(["onboarding", "consent"])).toBe("/onboarding/consent");
  });

  it("万一 ID の形が入っても置き換え、長すぎる名前は切る", () => {
    expect(screenNameOf(["messages", "0f8fad5b-d9cb-469f-a165-70867728950e"])).toBe(
      "/messages/[id]",
    );
    expect(screenNameOf(["a".repeat(300)])).toHaveLength(100);
  });

  it("集めるのは、Firebase の設定ファイルを入れたビルドで、開発用でないときだけ", () => {
    expect(shouldCollectAnalytics({ firebaseAnalytics: true }, false)).toBe(true);
    expect(shouldCollectAnalytics({ firebaseAnalytics: true }, true)).toBe(false);
    expect(shouldCollectAnalytics({ firebaseAnalytics: false }, false)).toBe(false);
    expect(shouldCollectAnalytics({ firebaseAnalytics: "true" }, false)).toBe(false);
    expect(shouldCollectAnalytics(undefined, false)).toBe(false);
    expect(shouldCollectAnalytics(null, false)).toBe(false);
  });

  it("画面が変わったときだけ、その画面の名前を送る（送れなくてもアプリは止めない）", async () => {
    const logScreenView = jest.fn(async () => {
      throw new Error("offline");
    });
    const client: AnalyticsClient = {
      setCollectionEnabled: jest.fn(),
      logScreenView,
      logQuestionnaireQuestion: jest.fn(),
    };
    // RNTL 14 では renderHook と rerender が非同期（await する）
    const { rerender } = await renderHook(
      ({ segments }: { segments: string[] }) => useScreenTracking(client, segments),
      { initialProps: { segments: ["(tabs)"] } },
    );
    expect(logScreenView).toHaveBeenLastCalledWith("/home");
    await rerender({ segments: ["(tabs)"] });
    expect(logScreenView).toHaveBeenCalledTimes(1);
    await rerender({ segments: ["messages", "[matchId]"] });
    expect(logScreenView).toHaveBeenCalledTimes(2);
    expect(logScreenView).toHaveBeenLastCalledWith("/messages/[matchId]");
  });

  it("計測しないビルドでは何も送らない", async () => {
    await expect(
      renderHook(() => useScreenTracking(null, ["(tabs)"])).then(() => "ok"),
    ).resolves.toBe("ok");
  });
});
