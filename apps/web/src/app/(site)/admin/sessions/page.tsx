import Link from "next/link";
import { todayInJapan } from "@sakini/shared";
import { Alert } from "@/components/ui/alert";
import { Card, PageTitle } from "@/components/ui/card";
import { requireOperatorPage } from "@/lib/admin-page";
import { estimateUsd, formatUsd } from "@/lib/llm-cost";

const SESSION_STATUS_LABELS = {
  queued: "待ち",
  running: "実行中",
  done: "完了",
  failed: "失敗",
} as const;

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** 日次バッチと LLM 費用（日ごとの集計）、選んだ日の会話の一覧 */
export default async function SessionsPage(props: PageProps<"/admin/sessions">) {
  const { admin } = await requireOperatorPage();
  const params = await props.searchParams;
  const requested = typeof params.date === "string" ? params.date : "";
  const date = DATE_PATTERN.test(requested) ? requested : todayInJapan();

  const [summaryResult, sessionsResult, limitResult] = await Promise.all([
    admin.rpc("batch_daily_summary", { p_days: 14 }),
    admin
      .from("agent_sessions")
      .select(
        "id, user_a, user_b, status, engine_name, engine_version, attempt, error, token_usage",
      )
      .eq("run_date", date)
      .order("created_at")
      .limit(300),
    admin.from("service_settings").select("value").eq("key", "daily_token_limit").maybeSingle(),
  ]);
  if (summaryResult.error) throw summaryResult.error;
  if (sessionsResult.error) throw sessionsResult.error;

  const tokenLimit = typeof limitResult.data?.value === "number" ? limitResult.data.value : null;
  const sessions = sessionsResult.data ?? [];
  const ids = [...new Set(sessions.flatMap((s) => [s.user_a, s.user_b]))];
  const { data: profiles } =
    ids.length > 0
      ? await admin.from("profiles").select("user_id, display_name").in("user_id", ids)
      : { data: [] };
  const names = new Map((profiles ?? []).map((p) => [p.user_id, p.display_name ?? "（未設定）"]));

  return (
    <div className="space-y-6">
      <PageTitle
        title="バッチと LLM 費用"
        lead="日次バッチの会話の数と、トークン数から計算した費用の目安です（請求額の正は Anthropic の管理画面）。"
      />

      {(summaryResult.data ?? []).length === 0 ? (
        <Alert>直近14日の会話はありません。</Alert>
      ) : (
        <ul className="space-y-2" aria-label="日ごとの集計">
          {(summaryResult.data ?? []).map((row) => (
            <li key={row.run_date}>
              <Card className="space-y-3 py-4">
                <div className="flex items-baseline justify-between gap-3">
                  <Link
                    href={`/admin/sessions?date=${row.run_date}`}
                    className="font-bold underline"
                  >
                    {row.run_date}
                  </Link>
                  <p className="text-sm">
                    <span className="text-muted">費用の目安 </span>
                    <span className="font-bold">{formatUsd(estimateUsd(row))}</span>
                  </p>
                </div>
                <dl className="grid grid-cols-3 gap-x-3 gap-y-2 text-sm">
                  <Stat label="完了" value={row.done} />
                  <Stat label="失敗" value={row.failed} />
                  <Stat label="待ち" value={row.queued + row.running} />
                  <Stat label="AIマッチング" value={row.proposal_pairs} />
                  <Stat label="本マッチング" value={row.matches} />
                  <Stat
                    label="トークン"
                    value={row.total_tokens.toLocaleString("ja-JP")}
                    note={
                      tokenLimit
                        ? `上限の${Math.round((row.total_tokens / tokenLimit) * 100)}%`
                        : undefined
                    }
                  />
                </dl>
              </Card>
            </li>
          ))}
        </ul>
      )}

      <section className="space-y-3">
        <h2 className="text-lg font-bold">{date} の会話</h2>
        {sessions.length === 0 ? (
          <Alert>この日の会話はありません。</Alert>
        ) : (
          <ul className="space-y-2">
            {sessions.map((s) => {
              const usage = (s.token_usage ?? {}) as Record<string, unknown>;
              const total = typeof usage.total_tokens === "number" ? usage.total_tokens : 0;
              return (
                <li key={s.id}>
                  <Link href={`/admin/sessions/${s.id}`} className="block">
                    <Card className="space-y-1 py-3">
                      <div className="flex items-center justify-between gap-3">
                        <p className="font-bold">
                          {names.get(s.user_a) ?? "退会"} × {names.get(s.user_b) ?? "退会"}
                        </p>
                        <span className="text-xs text-muted">
                          {SESSION_STATUS_LABELS[s.status]}
                        </span>
                      </div>
                      <p className="text-xs text-muted">
                        {s.engine_name} {s.engine_version}・試行 {s.attempt}回・
                        {total.toLocaleString("ja-JP")} トークン
                        {s.error ? `・${s.error}` : ""}
                      </p>
                    </Card>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}

function Stat({ label, value, note }: { label: string; value: number | string; note?: string }) {
  return (
    <div>
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="font-bold">
        {value}
        {note ? <span className="block text-xs font-normal text-muted">{note}</span> : null}
      </dd>
    </div>
  );
}
