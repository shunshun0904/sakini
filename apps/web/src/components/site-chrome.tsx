import Link from "next/link";
import { MINIMUM_AGE, PATHS } from "@sakini/shared";
import { BrandMark } from "@/components/brand-mark";

/** ロゴ（マークと文字） */
export function Logo() {
  return (
    <span className="flex items-center gap-2">
      <BrandMark size={28} />
      <span className="text-xl font-extrabold tracking-[0.02em] text-brand">Sakini</span>
    </span>
  );
}

/** 案内・手続きの画面の上部（ログイン前と、登録の手続き中） */
export function SiteHeader({ signedIn }: { signedIn: boolean }) {
  return (
    <header className="sticky top-0 z-10 border-b border-line/70 bg-surface/90 backdrop-blur">
      <div className="mx-auto flex h-14 max-w-md items-center justify-between px-4">
        <Link href={signedIn ? PATHS.onboarding : PATHS.top}>
          <Logo />
        </Link>
        {signedIn ? (
          <Link href={PATHS.home} className="text-sm font-bold text-brand">
            ホームへ
          </Link>
        ) : (
          <Link href={PATHS.login} className="text-sm font-bold text-brand">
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
    <header className="sticky top-0 z-10 border-b border-line/70 bg-surface/90 backdrop-blur">
      <div className="mx-auto flex h-14 max-w-md items-center px-4">
        <Link href={PATHS.home}>
          <Logo />
        </Link>
      </div>
    </header>
  );
}

export function SiteFooter() {
  return (
    <footer className="mt-16 border-t border-line">
      <div className="mx-auto max-w-md space-y-3 px-4 py-8 text-sm text-muted">
        <p className="font-bold text-ink">{MINIMUM_AGE}歳未満の方はご利用いただけません。</p>
        <nav className="flex flex-wrap gap-x-4 gap-y-2">
          <Link href={PATHS.pricing}>料金プラン</Link>
          <Link href={PATHS.terms}>利用規約</Link>
          <Link href={PATHS.privacy}>プライバシーポリシー</Link>
          <Link href={PATHS.about}>運営者情報</Link>
          <Link href={PATHS.contact}>お問い合わせ</Link>
          <Link href={PATHS.safety}>安全への取り組み</Link>
          <Link href={PATHS.accountDeletion}>アカウントの削除</Link>
          <Link href={PATHS.commerce}>特定商取引法に基づく表記</Link>
        </nav>
        <p>© Sakini</p>
      </div>
    </footer>
  );
}
