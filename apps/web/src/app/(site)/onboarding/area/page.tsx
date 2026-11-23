import type { Metadata } from "next";
import { PATHS, formatServiceArea, isNationwide } from "@sakini/shared";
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
        lead={
          isNationwide(serviceArea)
            ? "全国どこにお住まいでもご利用いただけます。お住まいの都道府県は、お相手に表示し、お相手探しの条件にも使います。"
            : `現在の提供エリアは${formatServiceArea(serviceArea)}です。エリア外の方は待機リストでお待ちいただき、提供を始めたらメールでお知らせします。`
        }
      />
      <AreaForm initial={state.profile.prefecture} />
    </div>
  );
}
