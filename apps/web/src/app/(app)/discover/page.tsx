import type { Metadata } from "next";
import { DISCOVER_TEXT, PATHS } from "@sakini/shared";
import { PageTitle } from "@/components/ui/card";
import { loadDiscover, loadPicks } from "@/lib/discover";
import { requirePageAccess } from "@/lib/onboarding";
import { DiscoverView } from "./discover-view";

export const metadata: Metadata = { title: DISCOVER_TEXT.title };

/**
 * さがす（設計判断 122）：毎晩のバッチが選んだ、互いの条件に合う人の一覧。選んだお相手とは、その夜に
 * あなたのAIが話す（1日に選べる人数まで。選ばれた人には知らせない）。はじめの一覧はサーバーで読み、
 * 絞り込み・続き・選ぶのは画面の中で API を呼ぶ
 */
export default async function DiscoverPage() {
  const { supabase } = await requirePageAccess(PATHS.discover);
  const [discover, picks] = await Promise.all([loadDiscover(supabase, {}), loadPicks(supabase)]);
  return (
    <div className="space-y-6">
      <PageTitle title={DISCOVER_TEXT.title} lead={DISCOVER_TEXT.lead} />
      <DiscoverView initial={discover} initialPicks={picks} />
    </div>
  );
}
