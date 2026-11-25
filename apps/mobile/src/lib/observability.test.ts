import type { ErrorEvent } from "@sentry/react-native";
import { scrubBreadcrumb, scrubEvent, sentryOptions, stripQuery } from "./observability";

describe("sentryOptions（アプリのエラー監視の設定。設計判断 93）", () => {
  it("DSN がなければ送らない", () => {
    const options = sentryOptions({ dsn: undefined, environment: undefined, dev: true });
    expect(options.enabled).toBe(false);
    expect(options.dsn).toBeUndefined();
    expect(sentryOptions({ dsn: "  ", environment: undefined, dev: false }).enabled).toBe(false);
  });

  it("DSN があれば送る。利用者の情報・画面の写し・処理時間・録画は送らない", () => {
    const options = sentryOptions({
      dsn: "https://public@o0.ingest.sentry.io/1",
      environment: undefined,
      dev: false,
    });
    expect(options).toMatchObject({
      enabled: true,
      environment: "production",
      sendDefaultPii: false,
      attachScreenshot: false,
      attachViewHierarchy: false,
      tracesSampleRate: 0,
      replaysSessionSampleRate: 0,
      replaysOnErrorSampleRate: 0,
    });
    expect(options.beforeSend).toBe(scrubEvent);
    expect(options.beforeBreadcrumb).toBe(scrubBreadcrumb);
  });

  it("環境の名前は、指定がなければ開発用のビルドかどうかで決める", () => {
    expect(sentryOptions({ dsn: undefined, environment: undefined, dev: true }).environment).toBe(
      "development",
    );
    expect(sentryOptions({ dsn: undefined, environment: "staging", dev: false }).environment).toBe(
      "staging",
    );
  });
});

describe("scrubEvent（送る前に個人情報になりうるものを消す）", () => {
  it("利用者・端末の名前を消し、機種と OS の版は残す", () => {
    const event = scrubEvent({
      type: undefined,
      user: { id: "u1", email: "user@example.com" },
      server_name: "たろうの iPhone",
      contexts: { device: { name: "たろうの iPhone", model: "Pixel 9" }, os: { name: "Android" } },
    } as ErrorEvent);
    expect(event.user).toBeUndefined();
    expect(event.server_name).toBeUndefined();
    expect(event.contexts?.device).toEqual({ model: "Pixel 9" });
    expect(event.contexts?.os).toEqual({ name: "Android" });
  });

  it("メッセージと例外の文のメールアドレスを伏せ、通信の記録の URL から問い合わせ部分を消す", () => {
    const event = scrubEvent({
      type: undefined,
      message: "user@example.com で失敗",
      exception: {
        values: [{ type: "Error", value: "Key (email)=(user@example.com) already exists" }],
      },
      request: {
        url: "https://example.supabase.co/rest/v1/profiles?user_id=eq.u1",
        headers: { a: "b" },
      },
      breadcrumbs: [
        {
          category: "fetch",
          data: {
            url: "https://example.supabase.co/storage/v1/object/sign/photos/a.jpg?token=secret",
          },
        },
        { category: "console", message: "user@example.com", data: { arguments: ["本文"] } },
      ],
    } as ErrorEvent);
    expect(event.message).toBe("[メールアドレス] で失敗");
    expect(event.exception?.values?.[0]?.value).toBe("Key (省略) already exists");
    expect(event.request).toEqual({ url: "https://example.supabase.co/rest/v1/profiles" });
    expect(event.breadcrumbs?.[0]?.data?.url).toBe(
      "https://example.supabase.co/storage/v1/object/sign/photos/a.jpg",
    );
    expect(event.breadcrumbs?.[1]).toEqual({ category: "console", message: "[メールアドレス]" });
  });
});

describe("stripQuery", () => {
  it("問い合わせ部分だけを消す", () => {
    expect(stripQuery("/messages/m1?x=1")).toBe("/messages/m1");
    expect(stripQuery("/messages/m1")).toBe("/messages/m1");
  });
});
