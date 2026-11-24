import type { Metadata } from "next";
import { PATHS, formatServiceArea, prefectureName } from "@sakini/shared";
import { ButtonLink } from "@/components/ui/button";
import { Card, PageTitle } from "@/components/ui/card";
import { requirePageAccess } from "@/lib/onboarding";
import { getServiceArea } from "@/lib/service-area";

export const metadata: Metadata = { title: "待機リスト" };

export default async function WaitlistPage() {
  const { state } = await requirePageAccess(PATHS.waitlist);
  const serviceArea = await getServiceArea();
  const name = prefectureName(state.profile.prefecture) ?? "お住まいの地域";

  return (
    <div className="space-y-6">
      <PageTitle
        title="待機リストに登録しました"
        lead={`${name}でSakiniの提供を始めたら、登録したメールアドレスにお知らせします。`}
      />
      <Card>
        <p className="text-sm text-muted">現在の提供エリア</p>
        <p className="mt-1 font-bold">{formatServiceArea(serviceArea)}</p>
        <p className="mt-3 text-sm text-muted">
          利用者が増えた地域から順に広げていきます。お住まいの地域を変えた場合は、登録し直してください。
        </p>
      </Card>
      <ButtonLink href={PATHS.area} variant="secondary">
        お住まいの地域を変更する
      </ButtonLink>
    </div>
  );
}
