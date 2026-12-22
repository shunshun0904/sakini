import type { Metadata } from "next";
import Link from "next/link";
import { ACQUAINTANCE_MAX, ACQUAINTANCE_TEXT, PATHS } from "@sakini/shared";
import { HelpLink } from "@/components/help-link";
import { ChevronLeftIcon } from "@/components/icons";
import { PageTitle } from "@/components/ui/card";
import { loadAcquaintances } from "@/lib/acquaintances";
import { requirePageAccess } from "@/lib/onboarding";
import { AcquaintanceSettings } from "./acquaintance-settings";

export const metadata: Metadata = { title: ACQUAINTANCE_TEXT.title };

/**
 * 知り合いを避ける（設計判断 207）。設定の画面から開く。審査待ちなど、使い始める前から登録できる。
 * 本人のクライアントで、DB 関数が本人の分だけを返す（種類と登録した日だけ。名前は残していない）
 */
export default async function AcquaintancesPage() {
  const { supabase } = await requirePageAccess(PATHS.acquaintances);
  const items = await loadAcquaintances(supabase);

  return (
    <div className="space-y-4">
      <Link
        href={PATHS.settings}
        className="-ml-1 inline-flex items-center gap-0.5 text-sm font-bold text-muted"
      >
        <ChevronLeftIcon width={18} height={18} />
        設定
      </Link>
      <PageTitle
        title={ACQUAINTANCE_TEXT.title}
        lead={
          <>
            {ACQUAINTANCE_TEXT.lead}
            <HelpLink to="acquaintance" label={ACQUAINTANCE_TEXT.title} className="ml-1" />
          </>
        }
      />
      <AcquaintanceSettings initialItems={items} max={ACQUAINTANCE_MAX} />
    </div>
  );
}
