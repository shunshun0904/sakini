import { SERVICE_PHASE_LABELS, toServicePhase } from "@sakini/shared";
import { Card, PageTitle } from "@/components/ui/card";
import { requireOperatorPage } from "@/lib/admin-page";
import { formatDateTime } from "@/lib/format";
import { PhaseForm } from "./phase-form";

/** サービスの段階（事前登録 → β版 → 正式公開）を切り替える */
export default async function PhasePage() {
  const { admin } = await requireOperatorPage();

  const registered = () =>
    admin
      .from("profiles")
      .select("user_id", { count: "exact", head: true })
      .in("status", ["active", "paused"]);
  const [{ data: setting }, all, reachable] = await Promise.all([
    admin
      .from("service_settings")
      .select("value, updated_at")
      .eq("key", "service_phase")
      .maybeSingle(),
    registered(),
    registered().eq("email_notifications", true),
  ]);
  const current = toServicePhase(setting?.value);

  return (
    <div className="space-y-6">
      <PageTitle
        title="サービスの段階"
        lead="事前登録 → β版 → 正式公開の順に進めます。β版までは、全員がメッセージを含むすべての機能を無料で使えます。"
      />
      <Card>
        <p className="text-sm text-muted">いまの段階</p>
        <p className="mt-1 text-xl font-bold">{SERVICE_PHASE_LABELS[current].title}</p>
        <p className="mt-1 text-sm">{SERVICE_PHASE_LABELS[current].description}</p>
        {setting?.updated_at ? (
          <p className="mt-2 text-xs text-muted">
            最後に変えた日時：{formatDateTime(setting.updated_at)}
          </p>
        ) : null}
      </Card>
      <Card>
        <p className="text-sm text-muted">登録している利用者（利用中・お休み中）</p>
        <p className="mt-1 font-bold">
          {all.count ?? 0}人
          <span className="ml-2 text-sm font-normal text-muted">
            うち、メールの通知がオンの人 {reachable.count ?? 0}人
          </span>
        </p>
      </Card>
      <PhaseForm current={current} reachableUsers={reachable.count ?? 0} />
    </div>
  );
}
