import { LINE_LOGIN_TEXT } from "@sakini/shared";
import Image from "next/image";
import lineIcon from "@/assets/login/line.png";

/**
 * 「LINEでログイン」のボタン（設計判断 212・261）。LINE のログインボタンのデザインガイドラインの色と状態に合わせる。
 * - 地は #06C755、文字は白。なぞると黒の10%、押すと黒の30%を重ねる。重ねるのは地の上だけで、縦線・文字・アイコンは
 *   その上に置く（白のまま暗くしない）
 * - LINE のアイコンと文字の間の縦線は、黒の8%
 * - LINE のアイコンは、LINE が配る公式の画像をそのまま使い、形・色・縦横の比を変えない（44px の素材の3倍の画像）
 * - 文字の左右は、アイコンの吹き出しの幅（33px）以上あける。文字は改行しない
 * 押せない状態は作らない（Google のボタンと同じく、ほかの操作の最中も押せる）
 */
export function LineLoginButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="group relative flex min-h-12 w-full items-stretch overflow-hidden rounded-lg bg-[#06C755] text-white"
    >
      <span
        aria-hidden
        className="pointer-events-none absolute inset-0 bg-black opacity-0 transition-opacity group-hover:opacity-10 group-active:opacity-30"
      />
      <span className="relative flex w-12 shrink-0 items-center justify-center">
        <Image src={lineIcon} alt="" width={44} height={44} unoptimized />
      </span>
      <span aria-hidden className="relative w-px bg-black/8" />
      <span className="relative flex flex-1 items-center justify-center px-9 text-base font-bold whitespace-nowrap">
        {LINE_LOGIN_TEXT.button}
      </span>
    </button>
  );
}
