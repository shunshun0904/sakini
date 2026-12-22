import { LAST_LOGIN_TEXT, type LoginMethod } from "@sakini/shared";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { SignOutForm } from "@/components/sign-out-form";

/**
 * 前回と違う方法でログインして、新しいアカウントの登録を始めたときの注意（同意の画面・メールアドレスの登録の画面。
 * 設計判断 216）。ボタンを押すとログアウトし、ログインの画面で前の方法の案内と印を出す（/auth/signout?switch=previous）
 */
export function OtherAccountNotice({ previous }: { previous: LoginMethod }) {
  return (
    <Alert tone="warn">
      <p>{LAST_LOGIN_TEXT.otherAccount(previous)}</p>
      <SignOutForm action="/auth/signout?switch=previous" className="mt-3">
        <Button type="submit" variant="secondary">
          {LAST_LOGIN_TEXT.switchBack(previous)}
        </Button>
      </SignOutForm>
    </Alert>
  );
}
