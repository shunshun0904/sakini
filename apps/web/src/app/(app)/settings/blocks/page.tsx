import type { Metadata } from "next";
import Link from "next/link";
import { BLOCK_LIST_TEXT, PATHS } from "@sakini/shared";
import { ChevronLeftIcon } from "@/components/icons";
import { PageTitle } from "@/components/ui/card";
import { loadBlocks, loadDiscoverHides } from "@/lib/blocks";
import { requirePageAccess } from "@/lib/onboarding";
import { BlockLists } from "./block-lists";

export const metadata: Metadata = { title: BLOCK_LIST_TEXT.title };

/**
 * ブロック・非表示にした人（設計判断 182）。設定の画面から開く。
 * 本人のクライアントで、DB 関数が本人の分だけを返す（相手からのブロックや非表示は出さない）
 */
export default async function BlocksPage() {
  const { supabase } = await requirePageAccess(PATHS.blocks);
  const [blocks, hides] = await Promise.all([loadBlocks(supabase), loadDiscoverHides(supabase)]);

  return (
    <div className="space-y-4">
      <Link
        href={PATHS.settings}
        className="-ml-1 inline-flex items-center gap-0.5 text-sm font-bold text-muted"
      >
        <ChevronLeftIcon width={18} height={18} />
        設定
      </Link>
      <PageTitle title={BLOCK_LIST_TEXT.title} />
      <BlockLists initialBlocks={blocks} initialHides={hides} />
    </div>
  );
}
