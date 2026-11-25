import Link from "next/link";
import { SERVICE_PHASE_LABELS, formatServiceArea, toServicePhase } from "@sakini/shared";
import { Card, PageTitle } from "@/components/ui/card";
import { TREND_COLUMNS, metricTiles, trendRows } from "@/lib/admin-metrics";
import { requireOperatorPage } from "@/lib/admin-page";
import { hoursSince } from "@/lib/time";

export default async function AdminDashboard() {
  const { admin } = await requireOperatorPage();

  const [
    pendingAge,
    oldestAge,
    pendingPhotos,
    openReports,
    urgentReports,
    openAiReports,
    openFlags,
    urgentFlags,
    openCautions,
    waitlisted,
    active,
    areas,
    phase,
    metrics,
    trends,
  ] = await Promise.all([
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
      .from("reports")
      .select("id", { count: "exact", head: true })
      .eq("status", "open")
      .eq("category", "minor"),
    admin
      .from("ai_content_reports")
      .select("id", { count: "exact", head: true })
      .eq("status", "open"),
    // 判定の AI が見つけた、会話の不適切な内容（設計判断 101）
    admin
      .from("conversation_flags")
      .select("id", { count: "exact", head: true })
      .eq("status", "open"),
    admin
      .from("conversation_flags")
      .select("id", { count: "exact", head: true })
      .eq("status", "open")
      .eq("category", "minor"),
    // 注意が出たメッセージのうち、運営がまだ確かめていないもの（設計判断 79）
    admin
      .from("messages")
      .select("id, message_caution_reviews!left(message_id)", { count: "exact", head: true })
      .not("caution", "is", null)
      .is("hidden_at", null)
      .is("message_caution_reviews", null),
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
    admin.from("service_settings").select("value").eq("key", "service_phase").maybeSingle(),
    admin.rpc("admin_metrics"),
    admin.rpc("admin_weekly_trends", { p_weeks: 8 }),
  ]);
  if (metrics.error) throw metrics.error;
  if (trends.error) throw trends.error;
  const metricRow = metrics.data?.[0];
  const trendTable = trendRows(trends.data ?? []);

  const oldestHours = oldestAge.data ? hoursSince(oldestAge.data.created_at) : null;

  const tiles = [
    { label: "年齢確認の審査待ち", value: pendingAge.count ?? 0, href: "/admin/age-verifications" },
    { label: "写真の審査待ち", value: pendingPhotos.count ?? 0, href: "/admin/photos" },
    {
      label: "未対応の通報",
      value: openReports.count ?? 0,
      href: "/admin/reports",
      note: (urgentReports.count ?? 0) > 0 ? `うち18歳未満の疑い ${urgentReports.count}件` : null,
    },
    {
      label: "未対応の AI の内容の報告",
      value: openAiReports.count ?? 0,
      href: "/admin/ai-reports",
    },
    {
      label: "未対応の会話の不適切な内容",
      value: openFlags.count ?? 0,
      href: "/admin/conversation-flags",
      note: (urgentFlags.count ?? 0) > 0 ? `うち18歳未満の疑い ${urgentFlags.count}件` : null,
    },
    {
      label: "確かめていない注意のメッセージ",
      value: openCautions.count ?? 0,
      href: "/admin/message-cautions",
    },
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
              {"note" in tile && tile.note ? (
                <p className="mt-1 text-xs font-bold text-danger">{tile.note}</p>
              ) : null}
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
      {metricRow ? (
        <section className="space-y-3" aria-labelledby="metrics-heading">
          <div>
            <h2 id="metrics-heading" className="text-lg font-bold">
              公開後に追う指標
            </h2>
            <p className="text-sm text-muted">
              設計書の指標です。期間は直近7日（LLM費用は直近30日）。LLM費用は日次バッチの会話のトークン数から計算した目安です（請求額の正は
              Anthropic の管理画面）。
            </p>
          </div>
          <ul className="grid grid-cols-1 gap-3">
            {metricTiles(metricRow).map((tile) => (
              <li key={tile.label}>
                <Card className="space-y-1">
                  <p className="text-sm text-muted">{tile.label}</p>
                  <p className="text-2xl font-bold">{tile.value}</p>
                  <p className="text-xs text-muted">{tile.detail}</p>
                  <p className="text-xs text-muted">見る理由：{tile.why}</p>
                </Card>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {trendTable.length > 0 ? (
        <section className="space-y-3" aria-labelledby="trends-heading">
          <div>
            <h2 id="trends-heading" className="text-lg font-bold">
              推移（直近8週）
            </h2>
            <p className="text-sm text-muted">
              週は月曜はじまり（日本時間）。AIマッチングは組の数、メッセージの開始はその週の本マッチングのうち1通以上あるもの。有料会員（週の終わり）は、運営への通知のタスクが1時間ごとに残す数で、残す前の週は「—」です。審査用アカウントは数えません。
            </p>
          </div>
          <div className="overflow-x-auto rounded-[var(--radius-card)] border border-line bg-surface">
            <table className="w-full min-w-[640px] text-sm">
              <thead>
                <tr className="border-b border-line text-left text-xs text-muted">
                  <th scope="col" className="px-3 py-2 font-bold">
                    週
                  </th>
                  {TREND_COLUMNS.map((column) => (
                    <th key={column.key} scope="col" className="px-3 py-2 text-right font-bold">
                      {column.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {trendTable.map((row) => (
                  <tr key={row.week} className="border-b border-line last:border-0">
                    <th scope="row" className="whitespace-nowrap px-3 py-2 text-left font-bold">
                      {row.week}
                      {row.thisWeek ? (
                        <span className="ml-1 text-xs text-muted">（今週）</span>
                      ) : null}
                    </th>
                    {TREND_COLUMNS.map((column) => (
                      <td
                        key={column.key}
                        className="whitespace-nowrap px-3 py-2 text-right tabular-nums"
                      >
                        {row[column.key]}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}
      <Link href="/admin/phase" className="block">
        <Card>
          <p className="text-sm text-muted">サービスの段階</p>
          <p className="mt-1 font-bold">
            {SERVICE_PHASE_LABELS[toServicePhase(phase.data?.value)].title}
          </p>
        </Card>
      </Link>
      <Card>
        <p className="text-sm text-muted">提供エリア</p>
        <p className="mt-1 font-bold">
          {formatServiceArea(
            Array.isArray(areas.data?.value) ? (areas.data.value as string[]) : [],
          )}
        </p>
      </Card>
    </div>
  );
}
