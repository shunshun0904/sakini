import type { Metadata } from "next";
import { PATHS, appViewPath } from "@sakini/shared";
import Link from "next/link";
import { LegalPage } from "@/components/legal-page";
import { isAppView } from "@/lib/app-view";
import { publicPageMetadata } from "@/lib/indexing";

export const metadata: Metadata = publicPageMetadata(PATHS.about, { title: "運営者情報" });

const ROWS: { label: string; value: string }[] = [
  { label: "サービス名", value: "Sakini（サキニ）" },
  { label: "運営者", value: "（公開前に記載）" },
  { label: "代表者", value: "（公開前に記載）" },
  { label: "所在地", value: "（公開前に記載）" },
  { label: "インターネット異性紹介事業の届出", value: "（届出後に記載）" },
  { label: "電気通信事業の届出", value: "（届出後に記載）" },
];

export default async function AboutPage() {
  // アプリ用の表示から移るときも、アプリ用の表示のまま（上下のメニューを出さない。設計判断 70）
  const contactHref = (await isAppView()) ? appViewPath(PATHS.contact) : PATHS.contact;
  return (
    <LegalPage title="運営者情報" updatedAt="2026-12-06">
      <dl className="divide-y divide-line rounded-2xl border border-line bg-surface">
        {ROWS.map((row) => (
          <div key={row.label} className="grid grid-cols-[8rem_1fr] gap-3 px-4 py-3">
            <dt className="text-muted">{row.label}</dt>
            <dd>{row.value}</dd>
          </div>
        ))}
      </dl>
      <p>
        お問い合わせは
        <Link href={contactHref} className="text-brand-strong underline">
          お問い合わせフォーム
        </Link>
        からお送りください。
      </p>
    </LegalPage>
  );
}
