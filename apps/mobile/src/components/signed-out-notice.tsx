import { SIGNED_OUT_TEXT } from "@sakini/shared";
import { useState } from "react";
import { Notice } from "@/components/ui";
import { takeSignedOutNotice } from "@/lib/sign-out";

/**
 * ログアウトしてログインの画面に移ったとき、「ログアウトしました。」と出す（Web と同じ文。設計判断 160）。
 * 画面を開いたときに1回だけ読む
 */
export function SignedOutNotice() {
  const [show] = useState(takeSignedOutNotice);
  return show ? <Notice tone="ok">{SIGNED_OUT_TEXT}</Notice> : null;
}
