import { describe, expect, it } from "vitest";
import { opensInApp } from "../src/app-links";

describe("アプリで開く Web の URL（設計判断 99）", () => {
  it("招待リンクと、メールに載せる画面はアプリで開く", () => {
    for (const path of [
      "/invite/AB12CD",
      "/home",
      "/proposals",
      "/proposals/p1",
      "/messages/m1",
      "/settings",
    ]) {
      expect(opensInApp(path), path).toBe(true);
    }
  });

  it("支払いへ行き着く画面や、そのほかの画面はブラウザで開く（設計判断 70）", () => {
    for (const path of [
      "/pricing",
      "/settings/billing",
      "/mypage",
      "/",
      "/login",
      "/invite/",
      "/homepage",
    ]) {
      expect(opensInApp(path), path).toBe(false);
    }
  });
});
