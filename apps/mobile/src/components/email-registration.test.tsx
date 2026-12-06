import { fireEvent, render, screen } from "@testing-library/react-native";
import type { ReactNode } from "react";
import { EMAIL_REGISTRATION_TEXT, LAST_LOGIN_TEXT } from "@sakini/shared";
import { EmailRegistrationView, type EmailCheckResult } from "./email-registration";
import { OtherAccountNotice } from "./last-login";

async function renderView({
  pendingEmail = null,
  onSubmit = jest.fn(async () => undefined),
  onCheck = jest.fn(async (): Promise<EmailCheckResult> => "notYet"),
  warning,
}: {
  pendingEmail?: string | null;
  onSubmit?: jest.Mock;
  onCheck?: jest.Mock;
  warning?: ReactNode;
} = {}) {
  const onOpenSettings = jest.fn();
  const onSignOut = jest.fn();
  await render(
    <EmailRegistrationView
      pendingEmail={pendingEmail}
      onSubmit={onSubmit}
      onCheck={onCheck}
      onOpenSettings={onOpenSettings}
      onSignOut={onSignOut}
      warning={warning}
    />,
  );
  return { onSubmit, onCheck, onOpenSettings, onSignOut };
}

describe("EmailRegistrationView（設計判断 211）", () => {
  it("メールアドレスを確かめてから、確認のメールを送る", async () => {
    const { onSubmit } = await renderView();
    expect(screen.getByText(EMAIL_REGISTRATION_TEXT.lead)).toBeTruthy();
    // 送る前は、登録を確かめるボタンを出さない
    expect(screen.queryByRole("button", { name: EMAIL_REGISTRATION_TEXT.check })).toBeNull();

    const input = () => screen.getByLabelText(EMAIL_REGISTRATION_TEXT.label);
    await fireEvent.changeText(input(), "yuta@");
    await fireEvent.press(screen.getByRole("button", { name: EMAIL_REGISTRATION_TEXT.submit }));
    expect(screen.getByText("メールアドレスの形式が正しくありません")).toBeTruthy();
    expect(onSubmit).not.toHaveBeenCalled();

    await fireEvent.changeText(input(), " Yuta@Example.com ");
    await fireEvent.press(screen.getByRole("button", { name: EMAIL_REGISTRATION_TEXT.submit }));
    expect(onSubmit).toHaveBeenCalledWith("yuta@example.com");
    expect(await screen.findByText(EMAIL_REGISTRATION_TEXT.sent("yuta@example.com"))).toBeTruthy();
    expect(screen.getByRole("button", { name: EMAIL_REGISTRATION_TEXT.check })).toBeTruthy();
  });

  it("送れなければ理由を出す", async () => {
    const onSubmit = jest.fn(async () => {
      throw new Error("このメールアドレスでは登録できません。");
    });
    await renderView({ onSubmit });
    await fireEvent.changeText(
      screen.getByLabelText(EMAIL_REGISTRATION_TEXT.label),
      "taken@example.com",
    );
    await fireEvent.press(screen.getByRole("button", { name: EMAIL_REGISTRATION_TEXT.submit }));
    expect(await screen.findByText("このメールアドレスでは登録できません。")).toBeTruthy();
  });

  it("確認を待っている間は、登録を確かめられる。まだなら、その旨を出す", async () => {
    const { onCheck } = await renderView({ pendingEmail: "wait@example.com" });
    expect(screen.getByText(EMAIL_REGISTRATION_TEXT.pending("wait@example.com"))).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: EMAIL_REGISTRATION_TEXT.check }));
    expect(onCheck).toHaveBeenCalled();
    expect(await screen.findByText(EMAIL_REGISTRATION_TEXT.notYet)).toBeTruthy();
  });

  it("確かめられなければ、もう一度試すよう案内する", async () => {
    const onCheck = jest.fn(async () => {
      throw new Error("network");
    });
    await renderView({ pendingEmail: "wait@example.com", onCheck });
    await fireEvent.press(screen.getByRole("button", { name: EMAIL_REGISTRATION_TEXT.check }));
    expect(
      await screen.findByText(
        "確かめられませんでした。電波の良いところで、もう一度お試しください。",
      ),
    ).toBeTruthy();
  });

  it("登録をやめたい人のために、設定（退会）とログアウトを出す", async () => {
    const { onOpenSettings, onSignOut } = await renderView();
    expect(screen.getByText(EMAIL_REGISTRATION_TEXT.leave)).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "設定を開く" }));
    expect(onOpenSettings).toHaveBeenCalled();
    await fireEvent.press(screen.getByRole("button", { name: EMAIL_REGISTRATION_TEXT.signOut }));
    expect(onSignOut).toHaveBeenCalled();
  });

  it("前回と違う方法でログインしたときの注意を、見出しの下に出す（設計判断 216）", async () => {
    const onSwitchBack = jest.fn(async () => undefined);
    await renderView({
      warning: <OtherAccountNotice previous="facebook" onSwitchBack={onSwitchBack} />,
    });
    expect(screen.getByText(LAST_LOGIN_TEXT.otherAccount("facebook"))).toBeTruthy();
    await fireEvent.press(
      screen.getByRole("button", { name: LAST_LOGIN_TEXT.switchBack("facebook") }),
    );
    expect(onSwitchBack).toHaveBeenCalledTimes(1);
  });
});
