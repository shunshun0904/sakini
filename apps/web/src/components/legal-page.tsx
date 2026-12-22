import type { ReactNode } from "react";
import { formatTermsDate, type TermsRevision } from "@sakini/shared";
import { Alert } from "@/components/ui/alert";
import { PageTitle } from "@/components/ui/card";

/** 規約・ポリシーなどの文書ページ。公開前に弁護士の確認を受けて差し替える下書きであることを明示する */
export function LegalPage({
  title,
  updatedAt,
  upcoming = null,
  children,
}: {
  title: string;
  updatedAt: string;
  /** これからの改定（規約とポリシーだけ。設計判断 255） */
  upcoming?: TermsRevision | null;
  children: ReactNode;
}) {
  return (
    <article className="space-y-6">
      <PageTitle title={title} lead={`最終更新日：${updatedAt}`} />
      <Alert tone="warn" title="下書き">
        この文面は開発用の下書きです。一般公開の前に、弁護士の確認を受けて正式な文面に差し替えます。
      </Alert>
      {upcoming ? (
        <Alert title="改定の予定">
          <p>
            {formatTermsDate(upcoming.effectiveOn)}
            に、利用規約・プライバシーポリシーを改定します。このページの文面は、その日に変わります。
          </p>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            {upcoming.changes.map((change) => (
              <li key={change}>{change}</li>
            ))}
          </ul>
        </Alert>
      ) : null}
      <div className="space-y-6 text-sm leading-7 [&_h2]:text-base [&_h2]:font-bold [&_li]:ml-5 [&_ol]:list-decimal [&_ul]:list-disc">
        {children}
      </div>
    </article>
  );
}
