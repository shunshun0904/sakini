import type { Metadata } from "next";
import { MINOR_PROHIBITED_NOTICE, PATHS } from "@sakini/shared";
import { PageTitle } from "@/components/ui/card";
import { publicPageMetadata } from "@/lib/indexing";
import { linkPreview } from "@/lib/link-preview";
import { getServicePhase } from "@/lib/service-phase";
import { TRIAL_TEXT } from "@/lib/trial";
import { TrialPanel } from "./trial-panel";

export const metadata: Metadata = publicPageMetadata(PATHS.trial, {
  title: TRIAL_TEXT.title,
  description: `${TRIAL_TEXT.lead}${MINOR_PROHIBITED_NOTICE}。`,
  ...linkPreview("trial"),
});

/** 登録の前に試せる見本（設計判断 248）。答えも結果もブラウザの中だけで扱う */
export default async function TrialPage() {
  const phase = await getServicePhase();
  return (
    <div className="space-y-6">
      <PageTitle title={TRIAL_TEXT.title} />
      <TrialPanel signUpLabel={phase === "prelaunch" ? "無料で事前登録する" : "無料で登録する"} />
      <p className="text-center text-xs text-muted">{MINOR_PROHIBITED_NOTICE}。</p>
    </div>
  );
}
