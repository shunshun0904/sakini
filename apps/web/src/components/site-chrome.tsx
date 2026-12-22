import Link from "next/link";
import { MINIMUM_AGE, PATHS } from "@sakini/shared";
import { AppDownloadLink } from "@/components/app-download-link";
import { BrandMark } from "@/components/brand-mark";
import { APP_DOWNLOAD_TEXT } from "@/lib/app-download";
import { publicEnv } from "@/lib/env";

/** ロゴ（マークと文字） */
export function Logo() {
  return (
    <span className="flex items-center gap-2">
      <BrandMark size={28} />
      <span className="font-display text-[1.625rem] font-semibold leading-none tracking-[0.12em] text-brand dark:text-brand-strong">
        Sakini
      </span>
    </span>
  );
}

// 上部はすりガラス。画面を切り替えても動かさない（名前を付けて、globals.css で切り替えの動きを止める）
const HEADER_CLASS =
  "sticky top-0 z-10 border-b border-line/60 bg-surface/70 backdrop-blur-xl backdrop-saturate-150";
const HEADER_STYLE = { viewTransitionName: "site-header" } as const;

/** 案内・手続きの画面の上部（ログイン前と、登録の手続き中） */
export function SiteHeader({ signedIn }: { signedIn: boolean }) {
  return (
    <header className={HEADER_CLASS} style={HEADER_STYLE}>
      <div className="site-column mx-auto flex h-14 max-w-md items-center justify-between px-4">
        <Link href={signedIn ? PATHS.onboarding : PATHS.top}>
          <Logo />
        </Link>
        {signedIn ? (
          <Link
            href={PATHS.home}
            data-header-action=""
            className="text-sm font-bold text-brand dark:text-brand-strong"
          >
            ホームへ
          </Link>
        ) : (
          <Link
            href={PATHS.login}
            data-header-action=""
            className="text-sm font-bold text-brand dark:text-brand-strong"
          >
            ログイン
          </Link>
        )}
      </div>
    </header>
  );
}

/** アプリの画面の上部（ロゴだけ。移動は下部のタブで行う） */
export function AppHeader() {
  return (
    <header className={HEADER_CLASS} style={HEADER_STYLE}>
      <div className="mx-auto flex h-14 max-w-md items-center px-4">
        <Link href={PATHS.home}>
          <Logo />
        </Link>
      </div>
    </header>
  );
}

export function SiteFooter() {
  // Google Play でアプリを公開してから出す（設計判断 127）
  const googlePlayPackage = publicEnv.googlePlayPackage;
  return (
    <footer className="mt-16 border-t border-line">
      <div className="site-column mx-auto max-w-md space-y-3 px-4 py-8 text-sm text-muted">
        <p className="font-bold text-ink">{MINIMUM_AGE}歳未満の方はご利用いただけません。</p>
        {googlePlayPackage ? (
          <AppDownloadLink pkg={googlePlayPackage} placement="footer" variant="link" />
        ) : null}
        <nav className="flex flex-wrap gap-x-4 gap-y-2">
          <Link href={PATHS.pricing}>料金プラン</Link>
          <Link href={PATHS.help}>ヘルプ</Link>
          <Link href={PATHS.terms}>利用規約</Link>
          <Link href={PATHS.privacy}>プライバシーポリシー</Link>
          <Link href={PATHS.about}>運営者情報</Link>
          <Link href={PATHS.contact}>お問い合わせ</Link>
          <Link href={PATHS.safety}>安全への取り組み</Link>
          <Link href={PATHS.accountDeletion}>アカウントの削除</Link>
          <Link href={PATHS.commerce}>特定商取引法に基づく表記</Link>
        </nav>
        {googlePlayPackage ? <p className="text-xs">{APP_DOWNLOAD_TEXT.trademark}</p> : null}
        <p>© Sakini</p>
      </div>
    </footer>
  );
}
