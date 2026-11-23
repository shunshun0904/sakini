import Link from "next/link";
import { formatServiceArea } from "@sakini/shared";
import { Card, PageTitle } from "@/components/ui/card";
import { requireOperatorPage } from "@/lib/admin-page";
import { hoursSince } from "@/lib/time";

export default async function AdminDashboard() {
  const { admin } = await requireOperatorPage();

  const [pendingAge, oldestAge, pendingPhotos, openReports, waitlisted, active, areas] =
    await Promise.all([
      admin
        .from("age_verifications")
        .select("id", { count: "exact", head: true })
        .eq("status", "pending"),
      admin
        .from("age_verifications")
        .select("created_at")
        .eq("status", "pending")
        .order("created_at")
        .limit(1)
        .maybeSingle(),
      admin
        .from("photos")
        .select("id", { count: "exact", head: true })
        .eq("review_status", "pending"),
      admin.from("reports").select("id", { count: "exact", head: true }).eq("status", "open"),
      admin
        .from("profiles")
        .select("user_id", { count: "exact", head: true })
        .eq("status", "waitlisted"),
      admin
        .from("profiles")
        .select("user_id", { count: "exact", head: true })
        .eq("status", "active")
        .not("age_verified_at", "is", null),
      admin
        .from("service_settings")
        .select("value")
        .eq("key", "service_area_prefectures")
        .maybeSingle(),
    ]);

  const oldestHours = oldestAge.data ? hoursSince(oldestAge.data.created_at) : null;

  const tiles = [
    { label: "年齢確認の審査待ち", value: pendingAge.count ?? 0, href: "/admin/age-verifications" },
    { label: "写真の審査待ち", value: pendingPhotos.count ?? 0, href: "/admin/photos" },
    { label: "未対応の通報", value: openReports.count ?? 0, href: "/admin/reports" },
    { label: "待機リスト", value: waitlisted.count ?? 0, href: "/admin/areas" },
    { label: "利用中（年齢確認済み）", value: active.count ?? 0, href: null },
  ];

  return (
    <div className="space-y-6">
      <PageTitle title="概要" />
      {oldestHours !== null ? (
        <p className="text-sm text-muted">最も古い年齢確認の審査待ち：{oldestHours}時間前</p>
      ) : null}
      <div className="grid grid-cols-2 gap-3">
        {tiles.map((tile) => {
          const body = (
            <Card className="h-full">
              <p className="text-sm text-muted">{tile.label}</p>
              <p className="mt-1 text-3xl font-bold">{tile.value}</p>
            </Card>
          );
          return tile.href ? (
            <Link key={tile.label} href={tile.href}>
              {body}
            </Link>
          ) : (
            <div key={tile.label}>{body}</div>
          );
        })}
      </div>
      <Card>
        <p className="text-sm text-muted">提供エリア</p>
        <p className="mt-1 font-bold">
          {formatServiceArea(
            Array.isArray(areas.data?.value) ? (areas.data.value as string[]) : [],
          )}
        </p>
      </Card>
      <p className="text-xs text-muted">
        通報対応、エージェント会話ログ、バッチ実行状況、LLM費用の画面は、マッチング機能（M3）と合わせて追加します。
      </p>
    </div>
  );
}
