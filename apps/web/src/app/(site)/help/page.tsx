import type { Metadata } from "next";
import Link from "next/link";
import {
  HELP_TEXT,
  PATHS,
  appViewPath,
  helpAppPath,
  helpItemId,
  helpPath,
  helpTopics,
  type AppWebPage,
  type HelpLink,
} from "@sakini/shared";
import { Phrases } from "@/components/phrases";
import { PageTitle } from "@/components/ui/card";
import { isAppView } from "@/lib/app-view";
import { publicPageMetadata } from "@/lib/indexing";

export const metadata: Metadata = publicPageMetadata(PATHS.help, {
  title: HELP_TEXT.title,
  description: HELP_TEXT.description,
});

const linkClass = "text-brand-strong underline underline-offset-4";

/**
 * ヘルプ（設計判断 256）。各画面の「くわしく」から、その答えを開いた状態で移ってくる（/help?q=block#block）。
 * 開け閉めは details だけで行い、JavaScript は使わない。アプリからも開く（?view=app。支払いへのリンクは置かない）
 */
export default async function HelpPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const appView = await isAppView();
  const opened = helpItemId((await searchParams).q);
  const topics = helpTopics(appView);
  const pageHref = (page: AppWebPage) => (appView ? appViewPath(page) : page);
  const linkHref = ({ page, anchor }: HelpLink) => `${pageHref(page)}${anchor ? `#${anchor}` : ""}`;

  return (
    <div className="space-y-8">
      <PageTitle title={HELP_TEXT.title} />
      <nav aria-label="ヘルプの見出し">
        <ul className="flex flex-wrap gap-2 text-sm font-bold">
          {topics.map((topic) => (
            <li key={topic.id}>
              <a
                href={`#${topic.id}`}
                className="inline-block rounded-full border border-line bg-surface px-4 py-2"
              >
                {topic.title}
              </a>
            </li>
          ))}
        </ul>
      </nav>
      {topics.map((topic) => (
        <section key={topic.id} id={topic.id} className="scroll-mt-20 space-y-3">
          <h2 className="text-lg font-bold">{topic.title}</h2>
          <ul className="divide-y divide-line overflow-hidden rounded-[var(--radius-card)] border border-line bg-surface">
            {topic.items.map((item) => (
              <li key={item.id}>
                <details
                  id={item.id}
                  open={item.id === opened}
                  className="group scroll-mt-20 px-4 py-3"
                >
                  <summary className="flex cursor-pointer list-none items-start justify-between gap-3 font-bold [&::-webkit-details-marker]:hidden">
                    <Phrases text={item.q} />
                    <span
                      aria-hidden="true"
                      className="mt-0.5 shrink-0 text-muted transition-transform group-open:rotate-45"
                    >
                      ＋
                    </span>
                  </summary>
                  <div className="mt-2 space-y-2 pb-1 text-sm leading-6">
                    {item.a.map((paragraph) => (
                      <p key={paragraph}>{paragraph}</p>
                    ))}
                    <p className="flex flex-wrap gap-x-4 gap-y-1">
                      {item.link ? (
                        <Link href={linkHref(item.link)} className={linkClass}>
                          {item.link.label}
                        </Link>
                      ) : null}
                      <a
                        href={appView ? helpAppPath(item.id) : helpPath(item.id)}
                        className="text-muted underline underline-offset-4"
                      >
                        {HELP_TEXT.permalink}
                      </a>
                    </p>
                  </div>
                </details>
              </li>
            ))}
          </ul>
        </section>
      ))}
      <p className="text-sm text-muted">
        {HELP_TEXT.contactLead}
        <Link href={pageHref(PATHS.contact)} className={`ml-1 ${linkClass}`}>
          {HELP_TEXT.contact}
        </Link>
      </p>
    </div>
  );
}
