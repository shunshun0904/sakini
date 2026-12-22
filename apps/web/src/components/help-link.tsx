import Link from "next/link";
import { HELP_TEXT, helpPath, type HelpTarget } from "@sakini/shared";

/**
 * 「くわしく」：画面には1行だけ出し、詳しい説明はヘルプの答えへ（設計判断 256）。
 * newTab は、入力の途中の画面に付ける（移ると、書きかけの内容が消えるため）
 */
export function HelpLink({
  to,
  label,
  newTab = false,
  className = "",
}: {
  /** ヘルプの中の行き先（質問か、見出し） */
  to: HelpTarget;
  /** 何についての「くわしく」か（読み上げ用。例：「年齢確認について、くわしく」） */
  label: string;
  newTab?: boolean;
  className?: string;
}) {
  return (
    <Link
      href={helpPath(to)}
      aria-label={`${label}について、${HELP_TEXT.more}`}
      {...(newTab ? { target: "_blank" } : {})}
      className={`inline-block text-sm text-muted underline underline-offset-4 ${className}`}
    >
      {HELP_TEXT.more}
    </Link>
  );
}
