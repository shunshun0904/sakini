import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { GOOGLE_LOGIN_TEXT } from "@sakini/shared";
import type { GoogleSignInResult } from "@/lib/google-sign-in";
import { GoogleSignInButton } from "./google-sign-in-button";

const button = () => screen.getByRole("button", { name: GOOGLE_LOGIN_TEXT.button });
// 押している間は、文字の代わりに回る印が出る（名前では探せない）
const busyButton = () => screen.getByRole("button");

/** 結果を後から決められる signIn（押している間の様子を確かめる） */
function deferredSignIn() {
  let resolve: (result: GoogleSignInResult) => void = () => {};
  const signIn = jest.fn(
    () =>
      new Promise<GoogleSignInResult>((done) => {
        resolve = done;
      }),
  );
  return { signIn, finish: (result: GoogleSignInResult) => resolve(result) };
}

describe("GoogleSignInButton（設計判断 210）", () => {
  it("「または」とボタンを出し、押すと signIn を呼ぶ。ログインできたら何も出さない", async () => {
    const signIn = jest.fn(async (): Promise<GoogleSignInResult> => ({ status: "signed-in" }));
    // RNTL 14 では render と fireEvent が非同期（await する）
    await render(<GoogleSignInButton signIn={signIn} />);
    expect(screen.getByText(GOOGLE_LOGIN_TEXT.divider)).toBeTruthy();
    await fireEvent.press(button());
    expect(signIn).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(GOOGLE_LOGIN_TEXT.failed)).toBeNull();
    expect(screen.queryByText(GOOGLE_LOGIN_TEXT.startFailed)).toBeNull();
  });

  it("押している間は押せず、画面に知らせる。続けて押しても1回だけ", async () => {
    const { signIn, finish } = deferredSignIn();
    const onPendingChange = jest.fn();
    await render(<GoogleSignInButton signIn={signIn} onPendingChange={onPendingChange} />);
    await fireEvent.press(button());
    await fireEvent.press(busyButton());
    expect(signIn).toHaveBeenCalledTimes(1);
    expect(onPendingChange).toHaveBeenLastCalledWith(true);
    expect(busyButton().props.accessibilityState).toMatchObject({ disabled: true, busy: true });

    await act(async () => finish({ status: "cancelled" }));
    expect(onPendingChange).toHaveBeenLastCalledWith(false);
    expect(button().props.accessibilityState).toMatchObject({ disabled: false, busy: false });
  });

  it("キャンセルしたときは何も出さない", async () => {
    const signIn = jest.fn(async (): Promise<GoogleSignInResult> => ({ status: "cancelled" }));
    await render(<GoogleSignInButton signIn={signIn} />);
    await fireEvent.press(button());
    expect(screen.queryByText(GOOGLE_LOGIN_TEXT.failed)).toBeNull();
    expect(screen.queryByText(GOOGLE_LOGIN_TEXT.startFailed)).toBeNull();
  });

  it("始められなかったときと、途中で失敗したときで文言を分ける。押し直すと消える", async () => {
    const signIn = jest
      .fn<Promise<GoogleSignInResult>, []>()
      .mockResolvedValueOnce({ status: "failed", reason: "start" })
      .mockResolvedValueOnce({ status: "failed", reason: "exchange" })
      .mockResolvedValueOnce({ status: "cancelled" });
    await render(<GoogleSignInButton signIn={signIn} />);

    await fireEvent.press(button());
    expect(screen.getByText(GOOGLE_LOGIN_TEXT.startFailed)).toBeTruthy();

    await fireEvent.press(button());
    expect(screen.queryByText(GOOGLE_LOGIN_TEXT.startFailed)).toBeNull();
    expect(screen.getByText(GOOGLE_LOGIN_TEXT.failed)).toBeTruthy();

    await fireEvent.press(button());
    expect(screen.queryByText(GOOGLE_LOGIN_TEXT.failed)).toBeNull();
  });

  it("思わぬ例外でも、失敗を知らせて押し直せるように戻す", async () => {
    const signIn = jest.fn(async (): Promise<GoogleSignInResult> => {
      throw new Error("boom");
    });
    const onPendingChange = jest.fn();
    await render(<GoogleSignInButton signIn={signIn} onPendingChange={onPendingChange} />);
    await fireEvent.press(button());
    expect(screen.getByText(GOOGLE_LOGIN_TEXT.failed)).toBeTruthy();
    expect(onPendingChange).toHaveBeenLastCalledWith(false);
    expect(button().props.accessibilityState).toMatchObject({ disabled: false });
  });

  it("ほかの操作の最中（disabled）は押せない", async () => {
    const signIn = jest.fn(async (): Promise<GoogleSignInResult> => ({ status: "signed-in" }));
    await render(<GoogleSignInButton signIn={signIn} disabled />);
    await fireEvent.press(button());
    expect(signIn).not.toHaveBeenCalled();
  });
});
