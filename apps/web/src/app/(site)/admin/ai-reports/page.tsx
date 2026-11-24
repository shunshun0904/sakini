import Link from "next/link";
import { AI_REPORT_CATEGORIES, AI_REPORT_SOURCE_LABELS } from "@sakini/shared";
import { Alert } from "@/components/ui/alert";
import { Card, PageTitle } from "@/components/ui/card";
import { requireOperatorPage } from "@/lib/admin-page";
import { formatDateTime } from "@/lib/format";
import { AiReportButtons } from "./ai-report-buttons";

const STATUS_LABELS = { open: "未対応", resolved: "対応済み", dismissed: "問題なし" } as const;
const CATEGORY_LABELS = new Map(AI_REPORT_CATEGORIES.map((c) => [c.value, c.label]));

/**
 * AI が作った内容の報告の一覧（設計判断 74。未対応を先に表示）。
 * 報告したときの内容（excerpt）をそのまま出す。AIどうしの会話は、会話のページで前後と判定も確かめられる
 */
export default async function AiReportsPage() {
  const { admin } = await requireOperatorPage();
  const { data: reports, error } = await admin
    .from("ai_content_reports")
    .select(
      "id, reporter_id, source, category, session_id, turn, excerpt, detail, status, created_at",
    )
    .order("status")
    .order("created_at", { ascending: false })
    .limit(100);
  if (error) throw error;

  const ids = [...new Set((reports ?? []).map((r) => r.reporter_id))];
  const { data: profiles } =
    ids.length > 0
      ? await admin.from("profiles").select("user_id, display_name").in("user_id", ids)
      : { data: [] };
  const names = new Map((profiles ?? []).map((p) => [p.user_id, p.display_name ?? "（未設定）"]));

  return (
    <div className="space-y-6">
      <PageTitle
        title="AI の内容の報告"
        lead="利用者が、AIどうしの会話・お相手の自己紹介・あなたのAIの設定とサンプル会話を報告したものです。届いた内容は、AI の指示や不適切な内容の検査を直すのに使います。お相手そのものへの苦情は「通報」で扱います。"
      />
      {(reports ?? []).length === 0 ? (
        <Alert tone="ok">報告はありません。</Alert>
      ) : (
        <ul className="space-y-3">
          {(reports ?? []).map((r) => (
            <li key={r.id}>
              <Card className={`space-y-2 ${r.status === "open" ? "border-danger/40" : ""}`}>
                <div className="flex items-center justify-between gap-3">
                  <p className="font-bold">
                    {AI_REPORT_SOURCE_LABELS[r.source]}・{CATEGORY_LABELS.get(r.category)}
                  </p>
                  <span className="text-xs text-muted">{STATUS_LABELS[r.status]}</span>
                </div>
                <p className="text-xs text-muted">
                  {formatDateTime(r.created_at)}・報告した人：
                  {names.get(r.reporter_id) ?? "退会した利用者"}
                  {r.turn !== null ? `・${r.turn + 1}番目の発言` : ""}
                </p>
                <pre className="max-h-64 overflow-y-auto whitespace-pre-wrap break-words rounded-xl bg-canvas p-3 font-sans text-sm">
                  {r.excerpt}
                </pre>
                {r.detail ? (
                  <p className="whitespace-pre-line text-sm">
                    <span className="font-bold">くわしい内容：</span>
                    {r.detail}
                  </p>
                ) : null}
                {r.session_id ? (
                  <Link href={`/admin/sessions/${r.session_id}`} className="text-sm underline">
                    この会話のページを見る
                  </Link>
                ) : null}
                {r.status === "open" ? <AiReportButtons reportId={r.id} /> : null}
              </Card>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
