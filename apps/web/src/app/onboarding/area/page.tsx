import type { Metadata } from "next";
import { PATHS, formatServiceArea } from "@sakini/shared";
import { OnboardingSteps } from "@/components/onboarding-steps";
import { PageTitle } from "@/components/ui/card";
import { requirePageAccess } from "@/lib/onboarding";
import { getServiceArea } from "@/lib/service-area";
import { AreaForm } from "./area-form";

export const metadata: Metadata = { title: "お住まいの地域" };

export default async function AreaPage() {
  const { state } = await requirePageAccess(PATHS.area);
  const serviceArea = await getServiceArea();

  return (
    <div>
      <OnboardingSteps current="area" />
      <PageTitle
        title="お住まいの都道府県"
        lead={`現在の提供エリアは${formatServiceArea(serviceArea)}です。エリア外の方は待機リストでお待ちいただき、提供を始めたらメールでお知らせします。`}
      />
      <AreaForm initial={state.profile.prefecture} />
    </div>
  );
}
