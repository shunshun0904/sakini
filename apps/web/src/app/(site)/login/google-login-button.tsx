import { GOOGLE_LOGIN_TEXT } from "@sakini/shared";
import Image from "next/image";
import googleLogo from "@/assets/login/google.png";
import { Phrases } from "@/components/phrases";

/**
 * 「Googleアカウントで続ける」のボタン（設計判断 210・262）。Google のブランドの決まり（Sign in with Google Branding
 * Guidelines）の色と形に合わせる。
 * - 明るいとき：地 #FFFFFF・ふち #747775・文字 #1F1F1F。暗いとき：地 #131314・ふち #8E918F・文字 #E3E3E3
 * - G のロゴは標準の色のまま、公式の素材の大きさ（20px）で出す。色・形・縦横の比を変えない
 * - 書体は、端末に Google Sans や Roboto があればそれを、なければ端末の書体を使う（重くしないため、読み込みは足さない）
 * - なぞる・押すと、文字の色を地の上だけに薄く重ねる（ロゴと文字の色は変えない）
 * 何のボタンかは文字で伝わるので、ロゴは読み上げに渡さない（alt=""）
 */
export function GoogleLoginButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="group relative flex min-h-12 w-full items-center justify-center gap-2.5 overflow-hidden rounded-full border border-[#747775] bg-white px-3 text-center font-['Google_Sans',Roboto,Arial,sans-serif] text-base font-medium text-[#1F1F1F] dark:border-[#8E918F] dark:bg-[#131314] dark:text-[#E3E3E3]"
    >
      <span
        aria-hidden
        className="pointer-events-none absolute inset-0 bg-current opacity-0 transition-opacity group-hover:opacity-8 group-active:opacity-12"
      />
      <Image
        src={googleLogo}
        alt=""
        width={20}
        height={20}
        unoptimized
        className="relative shrink-0"
      />
      <span className="relative">
        <Phrases text={GOOGLE_LOGIN_TEXT.button} />
      </span>
    </button>
  );
}
