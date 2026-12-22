import type { Metadata } from "next";
import type { ComponentType, SVGProps } from "react";
import {
  AI_PROMISE_SECTIONS,
  AI_PROMISE_TEXT,
  MINOR_PROHIBITED_NOTICE,
  PATHS,
  type AiPromiseSectionId,
} from "@sakini/shared";
import { CheckIcon, CloseIcon, HeartIcon, SparkleIcon } from "@/components/icons";
import { Card, PageTitle } from "@/components/ui/card";
import { publicPageMetadata } from "@/lib/indexing";

export const metadata: Metadata = publicPageMetadata(PATHS.promise, {
  title: AI_PROMISE_TEXT.title,
  description: `${AI_PROMISE_TEXT.lead}${MINOR_PROHIBITED_NOTICE}。`,
});

const ICONS: Record<AiPromiseSectionId, ComponentType<SVGProps<SVGSVGElement>>> = {
  talk: SparkleIcon,
  never: CloseIcon,
  decide: HeartIcon,
  stop: CheckIcon,
};

/** あなたのAIの約束（トップ・登録の終わり・マイページから開く。ログインしていなくても読める。設計判断 250） */
export default function PromisePage() {
  return (
    <div className="space-y-6">
      <PageTitle title={AI_PROMISE_TEXT.title} lead={AI_PROMISE_TEXT.lead} />
      {AI_PROMISE_SECTIONS.map(({ id, title, items }) => {
        const Icon = ICONS[id];
        return (
          <Card key={id} className="space-y-3">
            <h2 className="flex items-center gap-3 text-lg font-bold">
              <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-brand-soft text-brand dark:text-brand-strong">
                <Icon width={18} height={18} />
              </span>
              {title}
            </h2>
            <ul className="space-y-2.5 text-sm leading-6">
              {items.map((item) => (
                <li key={item} className="flex gap-2.5">
                  <span
                    aria-hidden="true"
                    className="mt-2.5 size-1.5 shrink-0 rounded-full bg-brand"
                  />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </Card>
        );
      })}
      <p className="text-sm text-muted">{AI_PROMISE_TEXT.note}</p>
    </div>
  );
}
