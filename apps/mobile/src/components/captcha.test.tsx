import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { Pressable, View } from "react-native";
import { CAPTCHA_ERROR_MESSAGE } from "@/lib/auth-messages";
import { CAPTCHA_TIMEOUT_MS, CaptchaError, useCaptcha } from "./captcha";
import { Text } from "./text";

type WebViewProps = {
  source: { uri: string };
  onMessage: (event: { nativeEvent: { data: string } }) => void;
  onShouldStartLoadWithRequest: (navigation: { url: string }) => boolean;
  onError: () => void;
};

// WebView は端末の部品なので、受け取った値を残すだけの偽物に替える
const mockWebViews: WebViewProps[] = [];
jest.mock("react-native-webview", () => {
  const { createElement } = jest.requireActual<typeof import("react")>("react");
  const { View: MockView } = jest.requireActual<typeof import("react-native")>("react-native");
  return {
    WebView: (props: WebViewProps) => {
      mockWebViews.push(props);
      return createElement(MockView, { testID: "captcha-webview" });
    },
  };
});

type Result = { token?: string; error?: unknown };

function Harness({
  enabled = true,
  lazy = false,
  onResult,
}: {
  enabled?: boolean;
  lazy?: boolean;
  onResult: (result: Result) => void;
}) {
  const captcha = useCaptcha(enabled, "https://sakini.example.jp", { lazy });
  return (
    <View>
      {captcha.view}
      <Text testID="status">{captcha.status}</Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="送る"
        onPress={() => {
          captcha.request().then(
            (token) => onResult({ token }),
            (error: unknown) => onResult({ error }),
          );
        }}
      >
        <Text>送る</Text>
      </Pressable>
    </View>
  );
}

const latest = () => {
  const props = mockWebViews.at(-1);
  if (!props) throw new Error("WebView が開いていません");
  return props;
};

async function post(message: object) {
  await act(async () => {
    latest().onMessage({ nativeEvent: { data: JSON.stringify(message) } });
  });
}

async function send() {
  await fireEvent.press(screen.getByRole("button", { name: "送る" }));
}

const status = () => screen.getByTestId("status").props.children as string;

beforeEach(() => {
  mockWebViews.length = 0;
});

// RNTL 14 では render と fireEvent が非同期（await する）
describe("CAPTCHA（Turnstile。設計判断 109）", () => {
  it("使わない設定なら WebView を開かず、トークンなしで進む", async () => {
    const onResult = jest.fn();
    await render(<Harness enabled={false} onResult={onResult} />);
    expect(screen.queryByTestId("captcha-webview")).toBeNull();
    await send();
    expect(onResult).toHaveBeenCalledWith({ token: undefined });
  });

  it("Web の確認の画面を開き、届いたトークンを1回だけ渡して、次のトークンを用意する", async () => {
    const onResult = jest.fn();
    await render(<Harness onResult={onResult} />);
    expect(latest().source.uri).toBe("https://sakini.example.jp/captcha");
    expect(screen.getByText("ロボットによる操作でないことを確かめています…")).toBeTruthy();

    await post({ type: "captcha-token", token: "t1" });
    expect(status()).toBe("ready");
    await send();
    expect(onResult).toHaveBeenCalledWith({ token: "t1" });
    // 使ったトークンは二度と渡さない
    expect(status()).toBe("waiting");
  });

  it("トークンが届く前に送ると、届くまで待ってから渡す", async () => {
    const onResult = jest.fn();
    await render(<Harness onResult={onResult} />);
    await send();
    expect(onResult).not.toHaveBeenCalled();
    await post({ type: "captcha-token", token: "t2" });
    expect(onResult).toHaveBeenCalledWith({ token: "t2" });
  });

  it("確かめられなかったら送らずに知らせ、もう一度確かめられる", async () => {
    const onResult = jest.fn();
    await render(<Harness onResult={onResult} />);
    await send();
    await post({ type: "captcha-error" });
    expect(onResult.mock.calls[0]?.[0].error).toBeInstanceOf(CaptchaError);
    expect(screen.getByText(CAPTCHA_ERROR_MESSAGE)).toBeTruthy();

    await fireEvent.press(screen.getByRole("button", { name: "もう一度確かめる" }));
    expect(status()).toBe("waiting");
  });

  it("Web が使っていないと知らせてきたら、WebView を閉じてトークンなしで進む", async () => {
    const onResult = jest.fn();
    await render(<Harness onResult={onResult} />);
    await post({ type: "captcha-disabled" });
    expect(screen.queryByTestId("captcha-webview")).toBeNull();
    await send();
    expect(onResult).toHaveBeenCalledWith({ token: undefined });
  });

  it("形の違う知らせは無視する", async () => {
    const onResult = jest.fn();
    await render(<Harness onResult={onResult} />);
    await act(async () => {
      latest().onMessage({ nativeEvent: { data: "hello" } });
    });
    await post({ type: "captcha-token", token: "" });
    expect(status()).toBe("waiting");
  });

  it("WebView は確認の画面と Turnstile のほかへは進ませない（設計判断 70）", async () => {
    await render(<Harness onResult={jest.fn()} />);
    const allow = latest().onShouldStartLoadWithRequest;
    expect(allow({ url: "https://sakini.example.jp/captcha" })).toBe(true);
    expect(allow({ url: "https://challenges.cloudflare.com/cdn-cgi/challenge-platform/x" })).toBe(
      true,
    );
    expect(allow({ url: "https://sakini.example.jp/pricing" })).toBe(false);
    expect(allow({ url: "https://sakini.example.jp/mypage" })).toBe(false);
  });

  it("あとで開く画面では、送るときに初めて開く", async () => {
    const onResult = jest.fn();
    await render(<Harness lazy onResult={onResult} />);
    expect(screen.queryByTestId("captcha-webview")).toBeNull();
    await send();
    expect(screen.getByTestId("captcha-webview")).toBeTruthy();
    await post({ type: "captcha-token", token: "t3" });
    expect(onResult).toHaveBeenCalledWith({ token: "t3" });
  });

  it("読み込めなかったときも、送らずに知らせる", async () => {
    const onResult = jest.fn();
    await render(<Harness onResult={onResult} />);
    await send();
    await act(async () => {
      latest().onError();
    });
    expect(onResult.mock.calls[0]?.[0].error).toBeInstanceOf(CaptchaError);
    expect(status()).toBe("failed");
  });

  it("時間内に確かめられなければ、時間切れとして知らせる", async () => {
    jest.useFakeTimers();
    try {
      const onResult = jest.fn();
      await render(<Harness onResult={onResult} />);
      await send();
      await act(async () => {
        jest.advanceTimersByTime(CAPTCHA_TIMEOUT_MS);
      });
      expect(onResult.mock.calls[0]?.[0].error).toBeInstanceOf(CaptchaError);
      expect(status()).toBe("failed");
    } finally {
      jest.useRealTimers();
    }
  });
});
