import { LAST_LOGIN_TEXT } from "@sakini/shared";

/** 前回ログインした方法のボタン（メールは入力の欄）の上に付ける印（設計判断 216） */
export function LastLoginBadge() {
  return (
    <p className="mb-1.5 text-center">
      <span className="inline-block rounded-full bg-brand px-2.5 py-0.5 text-xs font-bold text-white">
        {LAST_LOGIN_TEXT.badge}
      </span>
    </p>
  );
}
