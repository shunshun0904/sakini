import { ViewTransition, type ReactNode } from "react";

/**
 * 画面を切り替えるたびに、中身をふわっと出す（設計判断 116）。
 * テンプレートは切り替えのたびに作り直されるので、入る・出るの動きがここで付く（レイアウトは残るので付かない）。
 * 動きは globals.css の page-enter・page-exit。端末で「視差効果を減らす」にしていれば動かさない
 */
export default function Template({ children }: { children: ReactNode }) {
  return (
    <ViewTransition enter="page-enter" exit="page-exit" default="none">
      {children}
    </ViewTransition>
  );
}
