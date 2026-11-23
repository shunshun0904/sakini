import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { PROFILE_STATUS_LABELS } from "@sakini/shared";
import { Alert } from "@/components/ui/alert";
import { Card, PageTitle } from "@/components/ui/card";
import { requireOperatorPage } from "@/lib/admin-page";
import { formatDateTime } from "@/lib/format";
import { ResolveButtons } from "./resolve-buttons";

/**
 * 通報の詳細。人間同士のメッセージは、通報に付けられたマッチのものだけを表示する
 * （設計書「運営が中身を見るのは通報時に限る」）。
 */
export default async function ReportDetailPage(props: PageProps<"/admin/reports/[id]">) {
  const { admin } = await requireOperatorPage();
  const { id } = await props.params;
  if (!z.uuid().safeParse(id).success) notFound();

  const { data: report, error } = await admin
    .from("reports")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  if (error) throw error;
  if (!report) notFound();

  const [profilesResult, openResult, messagesResult, sessionResult] = await Promise.all([
    admin
      .from("profiles")
      .select("user_id, display_name, status")
      .in("user_id", [report.reporter_id, report.reported_id]),
    admin
      .from("reports")
      .select("id", { count: "exact", head: true })
      .eq("reported_id", report.reported_id)
      .eq("status", "open"),
    report.match_id
      ? admin
          .from("messages")
          .select("id, sender_id, body, created_at")
          .eq("match_id", report.match_id)
          .order("created_at")
          .limit(500)
      : Promise.resolve({ data: null, error: null }),
    admin
      .from("agent_sessions")
      .select("id")
      .or(
        `and(user_a.eq.${report.reporter_id},user_b.eq.${report.reported_id}),and(user_a.eq.${report.reported_id},user_b.eq.${report.reporter_id})`,
      )
      .maybeSingle(),
  ]);
  if (profilesResult.error) throw profilesResult.error;
  if (messagesResult.error) throw messagesResult.error;

  const profiles = new Map((profilesResult.data ?? []).map((p) => [p.user_id, p]));
  const reporter = profiles.get(report.reporter_id);
  const reported = profiles.get(report.reported_id);
  const reportedName = reported?.display_name ?? "（未設定）";

  return (
    <div className="space-y-6">
      <PageTitle title={`${reportedName}さんへの通報`} lead={formatDateTime(report.created_at)} />

      <Card className="space-y-3">
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
          <dt className="text-muted">通報された人</dt>
          <dd>
            {reportedName}（{reported ? PROFILE_STATUS_LABELS[reported.status] : "退会済み"}）
            <span className="block break-all text-xs text-muted">{report.reported_id}</span>
          </dd>
          <dt className="text-muted">通報した人</dt>
          <dd>
            {reporter?.display_name ?? "（未設定）"}
            <span className="block break-all text-xs text-muted">{report.reporter_id}</span>
          </dd>
          <dt className="text-muted">未対応の通報</dt>
          <dd>{openResult.count ?? 0}件（この人への通報）</dd>
        </dl>
        <div>
          <p className="text-sm font-bold">理由</p>
          <p className="whitespace-pre-line text-sm">{report.reason}</p>
        </div>
        {sessionResult.data ? (
          <Link href={`/admin/sessions/${sessionResult.data.id}`} className="text-sm underline">
            2人のエージェントの会話ログを見る
          </Link>
        ) : null}
      </Card>

      {report.match_id ? (
        <Card className="space-y-3">
          <p className="font-bold">通報に付けられた本マッチングのメッセージ</p>
          {(messagesResult.data ?? []).length === 0 ? (
            <p className="text-sm text-muted">メッセージはありません。</p>
          ) : (
            <ol className="space-y-2 text-sm">
              {(messagesResult.data ?? []).map((m) => (
                <li key={m.id} className="rounded-xl border border-line px-3 py-2">
                  <p className="text-xs text-muted">
                    {profiles.get(m.sender_id)?.display_name ?? "（未設定）"}・
                    {formatDateTime(m.created_at)}
                  </p>
                  <p className="whitespace-pre-wrap break-words">{m.body}</p>
                </li>
              ))}
            </ol>
          )}
        </Card>
      ) : null}

      {report.status === "open" ? (
        <ResolveButtons reportId={report.id} reportedName={reportedName} />
      ) : (
        <Alert
          tone="ok"
          title={report.status === "resolved" ? "対応済み" : "問題なしとして閉じました"}
        >
          {report.resolved_at ? formatDateTime(report.resolved_at) : null}
        </Alert>
      )}
      <Link href="/admin/reports" className="inline-block text-sm underline">
        通報の一覧へ戻る
      </Link>
    </div>
  );
}
