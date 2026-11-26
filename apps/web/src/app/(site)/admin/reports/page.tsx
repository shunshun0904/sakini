import Link from "next/link";
import { isUrgentReport, reportCategoryShortLabel, type ReportCategory } from "@sakini/shared";
import { Alert } from "@/components/ui/alert";
import { Card, PageTitle } from "@/components/ui/card";
import { requireOperatorPage } from "@/lib/admin-page";
import { formatDateTime } from "@/lib/format";

const STATUS_LABELS = { open: "未対応", resolved: "対応済み", dismissed: "問題なし" } as const;

/** 通報の一覧（未対応の18歳未満の疑いを最初に、次にほかの未対応を表示。設計判断 75） */
export default async function ReportsPage() {
  const { admin } = await requireOperatorPage();
  const { data, error } = await admin
    .from("reports")
    .select("id, reporter_id, reported_id, match_id, category, reason, status, created_at")
    .order("status")
    .order("created_at", { ascending: false })
    .limit(100);
  if (error) throw error;
  const urgent = (r: { status: string; category: ReportCategory }) =>
    r.status === "open" && isUrgentReport(r.category);
  // 並びは「未対応 → 対応済み」のまま、未対応の中で急ぐものを先にする（sort は安定）
  const reports = [...(data ?? [])].sort((a, b) => Number(urgent(b)) - Number(urgent(a)));
  const urgentCount = reports.filter(urgent).length;

  const ids = [...new Set(reports.flatMap((r) => [r.reporter_id, r.reported_id]))];
  const { data: profiles } =
    ids.length > 0
      ? await admin.from("profiles").select("user_id, display_name, status").in("user_id", ids)
      : { data: [] };
  const names = new Map((profiles ?? []).map((p) => [p.user_id, p.display_name ?? "（未設定）"]));
  const openCounts = new Map<string, number>();
  for (const r of reports) {
    if (r.status === "open")
      openCounts.set(r.reported_id, (openCounts.get(r.reported_id) ?? 0) + 1);
  }

  return (
    <div className="space-y-6">
      <PageTitle
        title="通報"
        lead="未対応の通報が一定数（service_settings の report_suspend_threshold）に達した人は、日次バッチの対象から自動的に外れます。18歳未満の疑いの通報は、1件で外れます（対応すると戻ります）。"
      />
      {urgentCount > 0 ? (
        <Alert tone="danger" title={`18歳未満の疑いの通報が ${urgentCount}件あります`}>
          先に確かめてください。18歳未満と確かめたら、利用停止にします。
        </Alert>
      ) : null}
      {reports.length === 0 ? (
        <Alert tone="ok">通報はありません。</Alert>
      ) : (
        <ul className="space-y-2">
          {reports.map((r) => (
            <li key={r.id}>
              <Link href={`/admin/reports/${r.id}`} className="block">
                <Card className={r.status === "open" ? "border-danger/40" : ""}>
                  <div className="flex items-center justify-between gap-3">
                    <p className="font-bold">
                      {names.get(r.reported_id) ?? "退会した利用者"}さんへの通報
                    </p>
                    <span className="text-xs text-muted">{STATUS_LABELS[r.status]}</span>
                  </div>
                  <p className="mt-1 flex flex-wrap items-center gap-2 text-sm">
                    {urgent(r) ? (
                      <span className="rounded-full bg-danger px-2 py-0.5 text-xs font-bold text-on-danger">
                        至急
                      </span>
                    ) : null}
                    <span className="font-bold">{reportCategoryShortLabel(r.category)}</span>
                  </p>
                  {r.reason ? <p className="mt-1 line-clamp-2 text-sm">{r.reason}</p> : null}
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
