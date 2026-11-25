import { captchaPageUrl, isAllowedCaptchaNavigation } from "./captcha";

const web = "https://sakini.example.jp";

describe("CAPTCHA の画面（設計判断 109）", () => {
  it("Web の /captcha を開く", () => {
    expect(captchaPageUrl(web)).toBe("https://sakini.example.jp/captcha");
  });

  it("進めるのは、確認の画面と Turnstile（Cloudflare）の部品だけ", () => {
    expect(isAllowedCaptchaNavigation("https://sakini.example.jp/captcha", web)).toBe(true);
    expect(isAllowedCaptchaNavigation("https://sakini.example.jp/captcha/", web)).toBe(true);
    expect(isAllowedCaptchaNavigation("https://sakini.example.jp/captcha?x=1", web)).toBe(true);
    expect(
      isAllowedCaptchaNavigation(
        "https://challenges.cloudflare.com/cdn-cgi/challenge-platform/h/b/turnstile/if/ov2",
        web,
      ),
    ).toBe(true);
    expect(isAllowedCaptchaNavigation("about:blank", web)).toBe(true);
  });

  it("ほかの Web（料金プラン・ログイン後の画面・ほかのサイト）へは進ませない（設計判断 70）", () => {
    expect(isAllowedCaptchaNavigation("https://sakini.example.jp/pricing", web)).toBe(false);
    expect(isAllowedCaptchaNavigation("https://sakini.example.jp/mypage", web)).toBe(false);
    expect(isAllowedCaptchaNavigation("https://sakini.example.jp/", web)).toBe(false);
    expect(isAllowedCaptchaNavigation("https://sakini.example.jp/captcha-x", web)).toBe(false);
    expect(isAllowedCaptchaNavigation("https://evil.example.com/captcha", web)).toBe(false);
    // 利用者名を付けた URL や、別のポート・スキームは別の場所として扱う
    expect(isAllowedCaptchaNavigation("https://evil@sakini.example.jp/captcha", web)).toBe(false);
    expect(isAllowedCaptchaNavigation("https://sakini.example.jp:8443/captcha", web)).toBe(false);
    expect(isAllowedCaptchaNavigation("http://sakini.example.jp/captcha", web)).toBe(false);
    expect(isAllowedCaptchaNavigation("https://challenges.cloudflare.com.evil.com/", web)).toBe(
      false,
    );
    expect(isAllowedCaptchaNavigation("intent://pay", web)).toBe(false);
    expect(isAllowedCaptchaNavigation("javascript:alert(1)", web)).toBe(false);
  });

  it("開発中の http の Web でも、同じ場所の確認の画面だけを許す", () => {
    const local = "http://192.168.1.10:3000";
    expect(isAllowedCaptchaNavigation("http://192.168.1.10:3000/captcha", local)).toBe(true);
    expect(isAllowedCaptchaNavigation("http://192.168.1.10:3000/home", local)).toBe(false);
  });
});
