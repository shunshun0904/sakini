import Link from "next/link";
import { Alert } from "@/components/ui/alert";
import { PageTitle } from "@/components/ui/card";
import { requireOperatorPage } from "@/lib/admin-page";
import {
  type AgentMonitoring,
  agentMonitoringSchema,
  MONITORING_PERIODS,
  parsePeriod,
} from "@/lib/agent-monitoring";
import { callWorker } from "@/lib/worker";
import { AgentReport } from "./report";
import { recordOperatorAction } from "@/lib/audit";

/**
 * AIの様子：直近の会話から、AI が本人の設定どおりに話しているか、本人らしさの評価、
 * 判定の点数を集計する（数えるのはワーカー。評価セットと同じ数え方）。
 */
export default async function AgentsPage(props: PageProps<"/admin/agents">) {
  const { admin, operator } = await requireOperatorPage();
  // 全員の AI の様子（話し方の例など）を見たことを残す（設計判断 85）
  await recordOperatorAction(admin, operator.id, { action: "view_agent_monitoring" });
  const params = await props.searchParams;
  const days = parsePeriod(params.days);

  let report: AgentMonitoring | null = null;
  try {
    const raw = await callWorker<unknown>("/internal/monitoring/agents", { days });
    report = agentMonitoringSchema.parse(raw);
  } catch (error) {
    console.error("[admin/agents] monitoring failed", error);
  }

  const userIds = [
    ...new Set((report?.outliers ?? []).flatMap((k) => k.items.map((i) => i.userId))),
  ];
  const { data: profiles } =
    userIds.length > 0
      ? await admin.from("profiles").select("user_id, display_name").in("user_id", userIds)
      : { data: [] };
  const names = new Map((profiles ?? []).map((p) => [p.user_id, p.display_name ?? "（未設定）"]));

  return (
    <div className="space-y-6">
      <PageTitle
        title="AIの様子"
        lead="直近の会話から、AI が本人の設定どおりに話しているか、本人らしさの評価、判定の点数を集計します。数え方は評価セットと同じで、文字の並びによる目安です。"
      />

      <nav className="flex gap-2 text-sm" aria-label="集計する期間">
        {MONITORING_PERIODS.map((p) => (
          <Link
            key={p}
            href={`/admin/agents?days=${p}`}
            aria-current={p === days ? "page" : undefined}
            className={`rounded-full border px-4 py-1.5 ${
              p === days ? "border-brand bg-brand text-white" : "border-line bg-surface"
            }`}
          >
            直近{p}日
          </Link>
        ))}
      </nav>

      {report === null ? (
        <Alert tone="danger" title="集計を取り出せませんでした">
          ワーカーが動いているかを確かめてください（内部API /internal/monitoring/agents）。
        </Alert>
      ) : report.sessions.total === 0 ? (
        <Alert>
          {report.from}〜{report.to} の会話はありません。
        </Alert>
      ) : (
        <AgentReport report={report} names={names} />
      )}
    </div>
  );
}
