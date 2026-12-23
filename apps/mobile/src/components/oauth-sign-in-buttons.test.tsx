import { act, fireEvent, render, screen, within } from "@testing-library/react-native";
import {
  APPLE_LOGIN_TEXT,
  FACEBOOK_LOGIN_TEXT,
  GOOGLE_LOGIN_TEXT,
  LAST_LOGIN_TEXT,
  LINE_LOGIN_TEXT,
  OAUTH_DIVIDER_TEXT,
  X_LOGIN_TEXT,
  type OAuthLoginProvider,
} from "@sakini/shared";
import { StyleSheet } from "react-native";
import type { OAuthSignInResult } from "@/lib/oauth-sign-in";
import { palettes } from "@/theme";
import { OAuthSignInButtons } from "./oauth-sign-in-buttons";

let mockScheme: "light" | "dark" = "light";
jest.mock("react-native/Libraries/Utilities/useColorScheme", () => ({
  __esModule: true,
  default: () => mockScheme,
}));
beforeEach(() => {
  mockScheme = "light";
});

const BOTH: OAuthLoginProvider[] = ["line", "google"];
const lineButton = () => screen.getByRole("button", { name: LINE_LOGIN_TEXT.button });
const googleButton = () => screen.getByRole("button", { name: GOOGLE_LOGIN_TEXT.button });
const xButton = () => screen.getByRole("button", { name: X_LOGIN_TEXT.button });
const facebookButton = () => screen.getByRole("button", { name: FACEBOOK_LOGIN_TEXT.button });
const appleButton = () => screen.getByRole("button", { name: APPLE_LOGIN_TEXT.button });
// 押している間の Google のボタンは、文字の代わりに回る印が出る（名前では探せない）
const busyButton = () => screen.getByRole("button", { busy: true });

/** 結果を後から決められる signIn（押している間の様子を確かめる） */
function deferredSignIn() {
  let resolve: (result: OAuthSignInResult) => void = () => {};
  const signIn = jest.fn(
    (_provider: OAuthLoginProvider) =>
      new Promise<OAuthSignInResult>((done) => {
        resolve = done;
      }),
  );
  return { signIn, finish: (result: OAuthSignInResult) => resolve(result) };
}

function signedIn() {
  return jest.fn(async (_provider: OAuthLoginProvider): Promise<OAuthSignInResult> => ({
    status: "signed-in",
  }));
}

/** ボタンの中の絵（読み上げに渡さないので、名前では探せない） */
function iconsIn(button: ReturnType<typeof lineButton>) {
  return within(button)
    .queryAllByTestId(/^oauth-icon-/, { includeHiddenElements: true })
    .map((icon) => ({
      id: icon.props.testID as string,
      source: icon.props.source,
      style: StyleSheet.flatten(icon.props.style),
    }));
}

describe("OAuthSignInButtons（設計判断 210・212・213・214・215）", () => {
  it("Apple のほかは、文字の前に公式のアイコンを置く。読み上げの名前は文字のまま（設計判断 261・262）", async () => {
    await render(
      <OAuthSignInButtons
        providers={["line", "apple", "google", "x", "facebook"]}
        signIn={signedIn()}
      />,
    );
    expect(iconsIn(lineButton())).toMatchObject([
      { id: "oauth-icon-line", style: { width: 44, height: 44 } },
    ]);
    expect(iconsIn(xButton())).toMatchObject([
      { id: "oauth-icon-x", style: { width: 20, height: 20 } },
    ]);
    expect(iconsIn(facebookButton())).toMatchObject([
      { id: "oauth-icon-facebook", style: { width: 24, height: 24 } },
    ]);
    expect(iconsIn(googleButton())).toMatchObject([
      { id: "oauth-icon-google", style: { width: 20, height: 20 } },
    ]);
    expect(iconsIn(appleButton())).toEqual([]);
    // 公式の色のまま出す（色を付け直さない）
    for (const button of [lineButton(), googleButton(), xButton(), facebookButton()]) {
      expect(iconsIn(button)[0]!.style.tintColor).toBeUndefined();
    }
  });

  it("X のロゴは、明るい地に黒、暗い地に白を出す（設計判断 261）", async () => {
    mockScheme = "light";
    const view = await render(<OAuthSignInButtons providers={["x"]} signIn={signedIn()} />);
    expect(iconsIn(xButton())[0]!.source).toBe(require("../../assets/login/x-black.png"));
    mockScheme = "dark";
    await view.rerender(<OAuthSignInButtons providers={["x"]} signIn={signedIn()} />);
    expect(iconsIn(xButton())[0]!.source).toBe(require("../../assets/login/x-white.png"));
  });

  it.each([
    ["light", { fill: "#FFFFFF", line: "#747775", text: "#1F1F1F" }],
    ["dark", { fill: "#131314", line: "#8E918F", text: "#E3E3E3" }],
  ] as const)(
    "Google のボタンは、Google の決めた色にする（%s。設計判断 262）",
    async (scheme, { fill, line, text }) => {
      mockScheme = scheme;
      await render(<OAuthSignInButtons providers={["google"]} signIn={signedIn()} />);
      expect(StyleSheet.flatten(googleButton().props.style)).toMatchObject({
        backgroundColor: fill,
        borderColor: line,
        borderWidth: 1,
      });
      const label = within(googleButton()).getByText(/Google/);
      expect(StyleSheet.flatten(label.props.style)).toMatchObject({ color: text });
      // G のロゴは、明暗とも同じ標準の色のものを使う
      expect(iconsIn(googleButton())[0]!.source).toBe(require("../../assets/login/google.png"));
    },
  );

  it("「または」と、LINE・Google の順のボタンを出し、押したサービスで signIn を呼ぶ", async () => {
    const signIn = signedIn();
    // RNTL 14 では render と fireEvent が非同期（await する）
    await render(<OAuthSignInButtons providers={BOTH} signIn={signIn} />);
    expect(screen.getByText(OAUTH_DIVIDER_TEXT)).toBeTruthy();
    const names = screen
      .getAllByRole("button")
      .map((button) => (button === lineButton() ? "line" : "google"));
    expect(names).toEqual(["line", "google"]);

    await fireEvent.press(lineButton());
    expect(signIn).toHaveBeenLastCalledWith("line");
    await fireEvent.press(googleButton());
    expect(signIn).toHaveBeenLastCalledWith("google");
    expect(screen.queryByText(LINE_LOGIN_TEXT.failed)).toBeNull();
    expect(screen.queryByText(GOOGLE_LOGIN_TEXT.failed)).toBeNull();
  });

  it("X のボタンは LINE・Google の後に出し、押すと X で signIn を呼び、失敗は X の文言で知らせる（設計判断 213）", async () => {
    const signIn = jest
      .fn<Promise<OAuthSignInResult>, [OAuthLoginProvider]>()
      .mockResolvedValueOnce({ status: "failed", reason: "exchange" });
    await render(<OAuthSignInButtons providers={["line", "google", "x"]} signIn={signIn} />);
    const buttons = screen.getAllByRole("button");
    expect(buttons).toHaveLength(3);
    expect(buttons[0]).toBe(lineButton());
    expect(buttons[1]).toBe(googleButton());
    expect(buttons[2]).toBe(xButton());

    await fireEvent.press(xButton());
    expect(signIn).toHaveBeenLastCalledWith("x");
    expect(screen.getByText(X_LOGIN_TEXT.failed)).toBeTruthy();
  });

  it("Facebook のボタンは X の後に出し、押すと Facebook で signIn を呼び、失敗は Facebook の文言で知らせる（設計判断 214）", async () => {
    const signIn = jest
      .fn<Promise<OAuthSignInResult>, [OAuthLoginProvider]>()
      .mockResolvedValueOnce({ status: "failed", reason: "exchange" });
    await render(
      <OAuthSignInButtons providers={["line", "google", "x", "facebook"]} signIn={signIn} />,
    );
    const buttons = screen.getAllByRole("button");
    expect(buttons).toHaveLength(4);
    expect(buttons[2]).toBe(xButton());
    expect(buttons[3]).toBe(facebookButton());

    await fireEvent.press(facebookButton());
    expect(signIn).toHaveBeenLastCalledWith("facebook");
    expect(screen.getByText(FACEBOOK_LOGIN_TEXT.failed)).toBeTruthy();
  });

  it("Apple のボタンは LINE の次に出し、押すと Apple で signIn を呼び、失敗は Apple の文言で知らせる（設計判断 215）", async () => {
    const signIn = jest
      .fn<Promise<OAuthSignInResult>, [OAuthLoginProvider]>()
      .mockResolvedValueOnce({ status: "failed", reason: "start" })
      .mockResolvedValueOnce({ status: "failed", reason: "exchange" });
    await render(
      <OAuthSignInButtons
        providers={["line", "apple", "google", "x", "facebook"]}
        signIn={signIn}
      />,
    );
    const buttons = screen.getAllByRole("button");
    expect(buttons).toHaveLength(5);
    expect(buttons[0]).toBe(lineButton());
    expect(buttons[1]).toBe(appleButton());
    expect(buttons[2]).toBe(googleButton());

    await fireEvent.press(appleButton());
    expect(signIn).toHaveBeenLastCalledWith("apple");
    expect(screen.getByText(APPLE_LOGIN_TEXT.startFailed)).toBeTruthy();
    await fireEvent.press(appleButton());
    expect(screen.getByText(APPLE_LOGIN_TEXT.failed)).toBeTruthy();
    expect(screen.queryByText(APPLE_LOGIN_TEXT.startFailed)).toBeNull();
  });

  it("出すボタンが1つもなければ、「または」も出さない", async () => {
    await render(<OAuthSignInButtons providers={[]} signIn={signedIn()} />);
    expect(screen.queryByText(OAUTH_DIVIDER_TEXT)).toBeNull();
    expect(screen.queryAllByRole("button")).toEqual([]);
  });

  it("押している間は、どのボタンも押せず、画面に知らせる。続けて押しても1回だけ", async () => {
    const { signIn, finish } = deferredSignIn();
    const onPendingChange = jest.fn();
    await render(
      <OAuthSignInButtons providers={BOTH} signIn={signIn} onPendingChange={onPendingChange} />,
    );
    await fireEvent.press(googleButton());
    await fireEvent.press(busyButton());
    await fireEvent.press(lineButton());
    expect(signIn).toHaveBeenCalledTimes(1);
    expect(onPendingChange).toHaveBeenLastCalledWith(true);
    expect(busyButton().props.accessibilityState).toMatchObject({ disabled: true, busy: true });
    expect(lineButton().props.accessibilityState).toMatchObject({ disabled: true, busy: false });

    await act(async () => finish({ status: "cancelled" }));
    expect(onPendingChange).toHaveBeenLastCalledWith(false);
    expect(googleButton().props.accessibilityState).toMatchObject({ disabled: false, busy: false });
    expect(lineButton().props.accessibilityState).toMatchObject({ disabled: false });
  });

  it("LINE で押している間は、LINE のボタンを押せない形（白い地）にし、途中であることを知らせる", async () => {
    const { signIn, finish } = deferredSignIn();
    await render(<OAuthSignInButtons providers={BOTH} signIn={signIn} />);
    const background = () => StyleSheet.flatten(lineButton().props.style).backgroundColor;
    expect(background()).toBe(palettes.light.lineLogin);

    await fireEvent.press(lineButton());
    expect(signIn).toHaveBeenCalledWith("line");
    expect(lineButton().props.accessibilityState).toMatchObject({ disabled: true, busy: true });
    expect(background()).toBe(palettes.light.white);
    // 押せない間は、アイコンも文字と同じ LINE の決めた色にする
    expect(iconsIn(lineButton())[0]!.style.tintColor).toBe(palettes.light.lineLoginDisabledText);
    expect(googleButton().props.accessibilityState).toMatchObject({ disabled: true });

    await act(async () => finish({ status: "signed-in" }));
    expect(background()).toBe(palettes.light.lineLogin);
  });

  it("キャンセルしたときは何も出さない", async () => {
    const signIn = jest.fn(async (): Promise<OAuthSignInResult> => ({ status: "cancelled" }));
    await render(<OAuthSignInButtons providers={BOTH} signIn={signIn} />);
    await fireEvent.press(lineButton());
    expect(screen.queryByText(LINE_LOGIN_TEXT.failed)).toBeNull();
    expect(screen.queryByText(LINE_LOGIN_TEXT.startFailed)).toBeNull();
  });

  it("どのサービスで、始められなかったか・途中で失敗したかで文言を分ける。押し直すと消える", async () => {
    const signIn = jest
      .fn<Promise<OAuthSignInResult>, [OAuthLoginProvider]>()
      .mockResolvedValueOnce({ status: "failed", reason: "start" })
      .mockResolvedValueOnce({ status: "failed", reason: "exchange" })
      .mockResolvedValueOnce({ status: "failed", reason: "callback" })
      .mockResolvedValueOnce({ status: "cancelled" });
    await render(<OAuthSignInButtons providers={BOTH} signIn={signIn} />);

    await fireEvent.press(lineButton());
    expect(screen.getByText(LINE_LOGIN_TEXT.startFailed)).toBeTruthy();

    await fireEvent.press(lineButton());
    expect(screen.queryByText(LINE_LOGIN_TEXT.startFailed)).toBeNull();
    expect(screen.getByText(LINE_LOGIN_TEXT.failed)).toBeTruthy();

    await fireEvent.press(googleButton());
    expect(screen.queryByText(LINE_LOGIN_TEXT.failed)).toBeNull();
    expect(screen.getByText(GOOGLE_LOGIN_TEXT.failed)).toBeTruthy();

    await fireEvent.press(googleButton());
    expect(screen.queryByText(GOOGLE_LOGIN_TEXT.failed)).toBeNull();
  });

  it("思わぬ例外でも、失敗を知らせて押し直せるように戻す", async () => {
    const signIn = jest.fn(async (): Promise<OAuthSignInResult> => {
      throw new Error("boom");
    });
    const onPendingChange = jest.fn();
    await render(
      <OAuthSignInButtons providers={BOTH} signIn={signIn} onPendingChange={onPendingChange} />,
    );
    await fireEvent.press(googleButton());
    expect(screen.getByText(GOOGLE_LOGIN_TEXT.failed)).toBeTruthy();
    expect(onPendingChange).toHaveBeenLastCalledWith(false);
    expect(googleButton().props.accessibilityState).toMatchObject({ disabled: false });
    expect(lineButton().props.accessibilityState).toMatchObject({ disabled: false });
  });

  it("ほかの操作の最中（disabled）は、どのボタンも押せない", async () => {
    const signIn = signedIn();
    await render(<OAuthSignInButtons providers={BOTH} signIn={signIn} disabled />);
    await fireEvent.press(lineButton());
    await fireEvent.press(googleButton());
    expect(signIn).not.toHaveBeenCalled();
    expect(lineButton().props.accessibilityState).toMatchObject({ disabled: true, busy: false });
  });

  it("前回この端末でログインした方法のボタンの上にだけ札を付け、並びは変えない（設計判断 216）", async () => {
    const view = await render(
      <OAuthSignInButtons providers={BOTH} signIn={signedIn()} lastProvider="google" />,
    );
    const badges = screen.getAllByText(LAST_LOGIN_TEXT.badge);
    expect(badges).toHaveLength(1);
    // 札から外へたどって最初にボタンを含むまとまりは、Google のボタンだけを含む（LINE の上ではない）
    let group = badges[0]!.parent;
    while (group && within(group).queryAllByRole("button").length === 0) group = group.parent;
    expect(group).toBeTruthy();
    expect(within(group!).getAllByRole("button")).toEqual([googleButton()]);
    // ボタンの並びは変えない
    expect(screen.getAllByRole("button")).toEqual([lineButton(), googleButton()]);

    // 前回の方法がない・いま出していない方法なら、札を出さない
    await view.rerender(<OAuthSignInButtons providers={BOTH} signIn={signedIn()} />);
    expect(screen.queryByText(LAST_LOGIN_TEXT.badge)).toBeNull();
    await view.rerender(
      <OAuthSignInButtons providers={BOTH} signIn={signedIn()} lastProvider="x" />,
    );
    expect(screen.queryByText(LAST_LOGIN_TEXT.badge)).toBeNull();
  });
});
