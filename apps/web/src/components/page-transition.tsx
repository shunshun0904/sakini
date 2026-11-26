import { ViewTransition, type ReactNode } from "react";

/**
 * 画面を切り替えるたびに、中身をふわっと出す（設計判断 116）。テンプレート（template.tsx）で使う。
 * テンプレートは切り替えのたびに作り直されるので、入る・出るの動きがここで付く（レイアウトは残るので付かない）。
 * 動きは globals.css の page-enter・page-exit。端末で「動きを減らす」にしていれば動かさない
 */
export function PageTransition({ children }: { children: ReactNode }) {
  return (
    <ViewTransition enter="page-enter" exit="page-exit" default="none">
      {children}
    </ViewTransition>
  );
}
