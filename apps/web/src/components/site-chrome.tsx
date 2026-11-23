import Link from "next/link";
import { MINIMUM_AGE, PATHS } from "@sakini/shared";
import { MessagesNavLink } from "@/components/messages-nav-link";

export function SiteHeader({ signedIn }: { signedIn: boolean }) {
  return (
    <header className="sticky top-0 z-10 border-b border-line/70 bg-canvas/90 backdrop-blur">
      <div className="mx-auto flex h-14 max-w-md items-center justify-between px-4">
        <Link href={signedIn ? PATHS.onboarding : PATHS.top} className="flex items-baseline gap-2">
          <span className="text-xl font-bold tracking-wide text-brand-strong">サキニ</span>
        </Link>
        {signedIn ? (
          <nav className="flex items-center gap-5 text-sm">
            <Link href={PATHS.home} className="text-muted hover:text-ink">
              ホーム
            </Link>
            <MessagesNavLink />
            <Link href={PATHS.settings} className="text-muted hover:text-ink">
              設定
            </Link>
          </nav>
        ) : (
          <Link href={PATHS.login} className="text-sm font-bold text-brand-strong">
            ログイン
          </Link>
        )}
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
          <Link href={PATHS.terms}>利用規約</Link>
          <Link href={PATHS.privacy}>プライバシーポリシー</Link>
          <Link href={PATHS.about}>運営者情報</Link>
          <Link href={PATHS.contact}>お問い合わせ</Link>
        </nav>
        <p>© サキニ</p>
      </div>
    </footer>
  );
}
