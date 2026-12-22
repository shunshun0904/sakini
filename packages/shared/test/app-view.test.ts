import { describe, expect, it } from "vitest";
import { APP_WEB_PAGES, appViewPath, isAppWebPage, wantsAppView } from "../src/app-view";
import { PATHS } from "../src/onboarding";

describe("アプリから開く Web の画面（設計判断 70）", () => {
  it("開けるのは、規約・プライバシーポリシー・運営者情報・お問い合わせ・安全への取り組み・アカウントの削除・ヘルプだけ", () => {
    expect(APP_WEB_PAGES).toEqual([
      PATHS.terms,
      PATHS.privacy,
      PATHS.about,
      PATHS.contact,
      PATHS.safety,
      PATHS.accountDeletion,
      PATHS.help,
    ]);
    // 料金プラン・特定商取引法の表記・ログイン後の画面は開かない（支払いへ行き着くため）
    for (const path of [
      PATHS.pricing,
      PATHS.commerce,
      PATHS.home,
      PATHS.discover,
      PATHS.mypage,
      PATHS.messages,
      PATHS.settings,
      PATHS.onboarding,
    ]) {
      expect(isAppWebPage(path)).toBe(false);
    }
  });

  it("アプリ用の表示のパスは ?view=app を付ける", () => {
    expect(appViewPath(PATHS.terms)).toBe("/terms?view=app");
    expect(appViewPath(PATHS.contact)).toBe("/contact?view=app");
  });

  it("決めた画面で ?view=app のときだけ、アプリ用の表示にする", () => {
    const app = new URLSearchParams("view=app");
    expect(wantsAppView("/terms", app)).toBe(true);
    expect(wantsAppView("/terms/", app)).toBe(true);
    expect(wantsAppView("/about", new URLSearchParams("x=1&view=app"))).toBe(true);
    expect(wantsAppView("/terms", new URLSearchParams())).toBe(false);
    expect(wantsAppView("/terms", new URLSearchParams("view=web"))).toBe(false);
    // 料金プランなどは、?view=app でも普段の表示のまま
    expect(wantsAppView("/pricing", app)).toBe(false);
    expect(wantsAppView("/home", app)).toBe(false);
    expect(wantsAppView("/", app)).toBe(false);
  });
});
