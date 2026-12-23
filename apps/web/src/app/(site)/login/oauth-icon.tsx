import type { OAuthLoginProvider } from "@sakini/shared";
import Image from "next/image";
import facebookLogo from "@/assets/login/facebook.png";
import xLogoBlack from "@/assets/login/x-black.png";
import xLogoWhite from "@/assets/login/x-white.png";

/**
 * ログインのボタンの文字の前に置く、公式のロゴ（設計判断 261）。形・色・縦横の比を変えない。
 * - Facebook は、丸ごとのロゴ（青い丸に白い f）を明暗とも同じ色で出す
 * - X は、明るい地に黒、暗い地に白のロゴを出す（明暗で使うほうだけを読む）
 * 文字との間は、ロゴの幅の半分以上（12px）あける（ボタンの gap の 8px に、ここで 4px 足す）。
 * LINE は LineLoginButton、Google は GoogleLoginButton が出す。Apple は文字だけなので、何も出さない。
 * 何のボタンかは文字で伝わるので、読み上げには渡さない（alt=""）
 */
export function OAuthIcon({ provider }: { provider: OAuthLoginProvider }) {
  if (provider === "facebook") {
    return (
      <Image
        src={facebookLogo}
        alt=""
        width={24}
        height={24}
        unoptimized
        className="mr-1 shrink-0"
      />
    );
  }
  if (provider === "x") {
    return (
      <picture className="mr-1 shrink-0">
        <source media="(prefers-color-scheme: dark)" srcSet={xLogoWhite.src} />
        <Image src={xLogoBlack} alt="" width={20} height={20} unoptimized />
      </picture>
    );
  }
  return null;
}
