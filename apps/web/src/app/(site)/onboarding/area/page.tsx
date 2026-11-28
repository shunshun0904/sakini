import type { Metadata } from "next";
import { PATHS, areaStepLead } from "@sakini/shared";
import { OnboardingSteps } from "@/components/onboarding-steps";
import { PageTitle } from "@/components/ui/card";
import { requirePageAccess } from "@/lib/onboarding";
import { getServiceArea } from "@/lib/service-area";
import { getServicePhase } from "@/lib/service-phase";
import { AreaForm } from "./area-form";

export const metadata: Metadata = { title: "お住まいの地域" };

export default async function AreaPage() {
  const { state } = await requirePageAccess(PATHS.area);
  const [serviceArea, phase] = await Promise.all([getServiceArea(), getServicePhase()]);

  return (
    <div>
      <OnboardingSteps current="area" />
      <PageTitle
        title="お住まいの都道府県"
        // 事前登録の間は、β版を始める地域（首都圏）を伝える（設計判断 142）
        lead={areaStepLead(serviceArea, phase)}
      />
      <AreaForm initial={state.profile.prefecture} />
    </div>
  );
}
