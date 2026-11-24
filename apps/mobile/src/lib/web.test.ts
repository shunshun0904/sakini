import * as WebBrowser from "expo-web-browser";
import { PATHS } from "@sakini/shared";
import { openWebPage, webPageUrl, webUrlFor } from "./web";

jest.mock("expo-web-browser", () => ({ openBrowserAsync: jest.fn(async () => ({})) }));

const WEB = "https://sakini.example.jp";

describe("アプリから開く Web の画面（設計判断 70）", () => {
  it("規約などは、上下のメニューを出さないアプリ用の表示（?view=app）で開く", async () => {
    expect(webPageUrl(WEB, PATHS.terms)).toBe(`${WEB}/terms?view=app`);
    expect(webPageUrl(WEB, PATHS.contact)).toBe(`${WEB}/contact?view=app`);

    await openWebPage(WEB, PATHS.privacy);
    expect(WebBrowser.openBrowserAsync).toHaveBeenCalledWith(`${WEB}/privacy?view=app`);
  });

  it("メールのボタンの行き先は、パスをそのまま付ける", () => {
    expect(webUrlFor(WEB, "/auth/confirm?next=%2Fhome")).toBe(`${WEB}/auth/confirm?next=%2Fhome`);
    expect(webUrlFor(WEB, "auth/confirm")).toBe(`${WEB}/auth/confirm`);
  });
});
