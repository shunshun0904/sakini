import Link from "next/link";
import { Alert } from "@/components/ui/alert";
import { Card, PageTitle } from "@/components/ui/card";
import { requireOperatorPage } from "@/lib/admin-page";
import { formatDateTime } from "@/lib/format";

const STATUS_LABELS = { open: "未対応", resolved: "対応済み", dismissed: "問題なし" } as const;

/** 通報の一覧（未対応を先に表示） */
export default async function ReportsPage() {
  const { admin } = await requireOperatorPage();
  const { data: reports, error } = await admin
    .from("reports")
    .select("id, reporter_id, reported_id, match_id, reason, status, created_at")
    .order("status")
    .order("created_at", { ascending: false })
    .limit(100);
  if (error) throw error;

  const ids = [...new Set((reports ?? []).flatMap((r) => [r.reporter_id, r.reported_id]))];
  const { data: profiles } =
    ids.length > 0
      ? await admin.from("profiles").select("user_id, display_name, status").in("user_id", ids)
      : { data: [] };
  const names = new Map((profiles ?? []).map((p) => [p.user_id, p.display_name ?? "（未設定）"]));
  const openCounts = new Map<string, number>();
  for (const r of reports ?? []) {
    if (r.status === "open")
      openCounts.set(r.reported_id, (openCounts.get(r.reported_id) ?? 0) + 1);
  }

  return (
    <div className="space-y-6">
      <PageTitle
        title="通報"
        lead="未対応の通報が一定数（service_settings の report_suspend_threshold）に達した人は、日次バッチの対象から自動的に外れます。"
      />
      {(reports ?? []).length === 0 ? (
        <Alert tone="ok">通報はありません。</Alert>
      ) : (
        <ul className="space-y-2">
          {(reports ?? []).map((r) => (
            <li key={r.id}>
              <Link href={`/admin/reports/${r.id}`} className="block">
                <Card className={r.status === "open" ? "border-danger/40" : ""}>
                  <div className="flex items-center justify-between gap-3">
                    <p className="font-bold">
                      {names.get(r.reported_id) ?? "退会した利用者"}さんへの通報
                    </p>
                    <span className="text-xs text-muted">{STATUS_LABELS[r.status]}</span>
                  </div>
                  <p className="mt-1 line-clamp-2 text-sm">{r.reason}</p>
                  <p className="mt-1 text-xs text-muted">
                    {formatDateTime(r.created_at)}・通報した人：
                    {names.get(r.reporter_id) ?? "退会した利用者"}
                    {r.match_id ? "・メッセージあり" : ""}
                    {r.status === "open" && (openCounts.get(r.reported_id) ?? 0) > 1
                      ? `・この人への未対応の通報 ${openCounts.get(r.reported_id)}件`
                      : ""}
                  </p>
                </Card>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
