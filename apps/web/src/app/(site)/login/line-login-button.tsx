import { LINE_LOGIN_TEXT } from "@sakini/shared";

/**
 * 「LINEでログイン」のボタン（設計判断 212）。LINE のログインボタンのデザインガイドラインの色と状態に合わせる。
 * - 地は #06C755、文字は白。なぞると黒の10%、押すと黒の30%を、ボタン全体に重ねる
 * - LINE のアイコンと文字の間の縦線は、黒の8%
 * - LINE のアイコンは、LINE が配る公式の画像だけを使い、形・色・縦横の比を変えない
 * 押せない状態は作らない（Google のボタンと同じく、ほかの操作の最中も押せる）
 */
export function LineLoginButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="group relative flex min-h-12 w-full items-stretch overflow-hidden rounded-lg bg-[#06C755] text-white"
    >
      <span aria-hidden className="w-px bg-black/8" />
      <span className="flex flex-1 items-center justify-center px-6 text-base font-bold">
        {LINE_LOGIN_TEXT.button}
      </span>
      <span
        aria-hidden
        className="pointer-events-none absolute inset-0 bg-black opacity-0 transition-opacity group-hover:opacity-10 group-active:opacity-30"
      />
    </button>
  );
}
