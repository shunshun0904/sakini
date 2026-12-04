import type { Metadata } from "next";
import { PATHS, serviceAreaLead } from "@sakini/shared";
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
      {/* 全国のときは、日本国内にお住まいの方が対象だと書く（アプリと同じ文言。設計判断 184） */}
      <PageTitle title="お住まいの都道府県" lead={serviceAreaLead(serviceArea)} />
      <AreaForm initial={state.profile.prefecture} />
    </div>
  );
}
