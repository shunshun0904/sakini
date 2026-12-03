import { render, screen } from "@testing-library/react-native";
import { SIGNED_OUT_TEXT } from "@sakini/shared";
import { signOutHere } from "@/lib/sign-out";
import { SignedOutNotice } from "./signed-out-notice";

jest.mock("@/lib/push", () => ({ forgetPushToken: jest.fn(async () => undefined) }));

describe("SignedOutNotice（設計判断 160）", () => {
  it("ログアウトしたあとのログインの画面に1回だけ「ログアウトしました。」と出す", async () => {
    const supabase = { auth: { signOut: jest.fn(async () => ({ error: null })) } };
    await signOutHere(supabase as never, { unregisterPushToken: jest.fn() });

    // RNTL 14 では render が非同期（await する）
    const first = await render(<SignedOutNotice />);
    expect(screen.getByText(SIGNED_OUT_TEXT)).toBeTruthy();
    await first.unmount();

    // 開き直したときは出さない
    await render(<SignedOutNotice />);
    expect(screen.queryByText(SIGNED_OUT_TEXT)).toBeNull();
  });

  it("ログアウトしていなければ何も出さない", async () => {
    await render(<SignedOutNotice />);
    expect(screen.queryByText(SIGNED_OUT_TEXT)).toBeNull();
  });
});
