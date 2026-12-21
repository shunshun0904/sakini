import Link from "next/link";
import { AGENT_DAILY_LIMITS, todayInJapan } from "@sakini/shared";
import { Alert } from "@/components/ui/alert";
import { Card, PageTitle } from "@/components/ui/card";
import { requireOperatorPage } from "@/lib/admin-page";
import { cacheReadShare, estimateUsd, formatUsd, summarizeCost } from "@/lib/llm-cost";

const SESSION_STATUS_LABELS = {
  queued: "待ち",
  running: "実行中",
  talking: "数晩の会話の途中",
  done: "完了",
  failed: "失敗",
} as const;

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** 費用のまとめの期間（日）と、日ごとの集計を並べる日数 */
const SUMMARY_DAYS = 30;
const LIST_DAYS = 14;

/** 呼び出しの種類（設計判断 98） */
const KIND_LABELS: Record<string, string> = {
  agent: "会話の発言",
  agent_discarded: "作り直しで捨てた発言（機械の確かめ。設計判断 234）",
  review: "毎晩の安全の確かめ（数晩の会話。設計判断 197）",
  judge: "判定",
  unknown: "内訳なし（記録する前の会話）",
};

/** 1日の上限がある操作（設計判断 153）。上限に当たった人の数を出す */
const LIMIT_LABELS: Record<string, string> = {
  agentGenerate: `あなたのAIのすぐの作り直し（1日${AGENT_DAILY_LIMITS.regenerate}回まで）`,
  agentPreview: `サンプル会話（1日${AGENT_DAILY_LIMITS.preview}回まで）`,
};

function percent(value: number | null): string {
  return value === null ? "—" : `${Math.round(value * 100)}%`;
}

/** 日次バッチと LLM 費用（日ごとの集計）、選んだ日の会話の一覧 */
export default async function SessionsPage(props: PageProps<"/admin/sessions">) {
  const { admin } = await requireOperatorPage();
  const params = await props.searchParams;
  const requested = typeof params.date === "string" ? params.date : "";
  const date = DATE_PATTERN.test(requested) ? requested : todayInJapan();

  const [summaryResult, sessionsResult, limitResult, kindsResult, countsResult, denialsResult] =
    await Promise.all([
      admin.rpc("batch_daily_summary", { p_days: SUMMARY_DAYS }),
      admin
        .from("agent_sessions")
        .select(
          "id, user_a, user_b, status, engine_name, engine_version, attempt, error, token_usage",
        )
        .eq("run_date", date)
        .order("created_at")
        .limit(300),
      admin.from("service_settings").select("value").eq("key", "daily_token_limit").maybeSingle(),
      admin.rpc("admin_llm_usage_by_kind", { p_days: SUMMARY_DAYS }),
      admin
        .from("daily_counts")
        .select("day, active_users")
        .order("day", { ascending: false })
        .limit(SUMMARY_DAYS + 1),
      admin.rpc("admin_rate_limit_denials", { p_days: SUMMARY_DAYS }),
    ]);
  if (summaryResult.error) throw summaryResult.error;
  if (sessionsResult.error) throw sessionsResult.error;
  if (kindsResult.error) throw kindsResult.error;
  if (countsResult.error) throw countsResult.error;
  if (denialsResult.error) throw denialsResult.error;
  const denials = new Map((denialsResult.data ?? []).map((d) => [d.name, d]));

  const days = summaryResult.data ?? [];
  const activeUsers = new Map((countsResult.data ?? []).map((d) => [d.day, d.active_users]));
  const period = summarizeCost(days, activeUsers);
  const kinds = (kindsResult.data ?? []).map((k) => ({ ...k, usd: estimateUsd(k) }));
  const agentCache = kinds.find((k) => k.kind === "agent");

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

      <section className="space-y-2" aria-label={`直近${SUMMARY_DAYS}日の費用`}>
        <h2 className="text-lg font-bold">直近{SUMMARY_DAYS}日の費用</h2>
        <Card className="space-y-3 py-4 text-sm">
          <dl className="grid grid-cols-2 gap-x-3 gap-y-2">
            <Stat label="費用の目安" value={formatUsd(period.usd)} />
            <Stat
              label="1会話あたり"
              value={period.perSessionUsd === null ? "—" : formatUsd(period.perSessionUsd)}
              note={`会話 ${period.sessions.toLocaleString("ja-JP")}件`}
            />
            <Stat
              label="利用中の人1人あたり"
              value={period.perUserUsd === null ? "—" : formatUsd(period.perUserUsd)}
              note={`${SUMMARY_DAYS}日分`}
            />
            <Stat
              label="会話の発言のキャッシュ"
              value={percent(agentCache ? cacheReadShare(agentCache) : null)}
              note="入力のうちキャッシュから読んだ割合（80%以上が目安）"
            />
          </dl>
          {kinds.length > 0 ? (
            <table className="w-full text-left">
              <caption className="sr-only">呼び出しの種類ごとの費用</caption>
              <thead className="text-xs text-muted">
                <tr>
                  <th className="py-1 pr-3 font-normal">種類</th>
                  <th className="py-1 pr-3 font-normal">費用の目安</th>
                  <th className="py-1 pr-3 font-normal">割合</th>
                  <th className="py-1 font-normal">キャッシュ</th>
                </tr>
              </thead>
              <tbody>
                {kinds.map((k) => (
                  <tr key={k.kind} className="border-t border-line">
                    <th scope="row" className="py-1 pr-3 font-normal">
                      {KIND_LABELS[k.kind] ?? k.kind}
                    </th>
                    <td className="py-1 pr-3">{formatUsd(k.usd)}</td>
                    <td className="py-1 pr-3">
                      {percent(period.usd > 0 ? k.usd / period.usd : null)}
                    </td>
                    <td className="py-1">{percent(cacheReadShare(k))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : null}
          <p className="text-xs text-muted">
            日次バッチの会話の分です。あなたのAIを作る費用（登録と質問票の直し）と、サンプル会話の費用は入りません
            （すぐの作り直しは1人1日{AGENT_DAILY_LIMITS.regenerate}回、サンプル会話は
            {AGENT_DAILY_LIMITS.preview}回まで。設計判断 153）。
            1人あたりは、費用を利用中の人（年齢確認済み）の日ごとの数の平均で割った目安です。
          </p>
        </Card>
      </section>

      <section className="space-y-2" aria-label={`直近${SUMMARY_DAYS}日に上限に当たった人`}>
        <h2 className="text-lg font-bold">直近{SUMMARY_DAYS}日に上限に当たった人</h2>
        <Card className="space-y-3 py-4 text-sm">
          <table className="w-full text-left">
            <caption className="sr-only">1日の上限に当たった人の数</caption>
            <thead className="text-xs text-muted">
              <tr>
                <th className="py-1 pr-3 font-normal">操作</th>
                <th className="py-1 pr-3 font-normal">人数</th>
                <th className="py-1 font-normal">のべ日数</th>
              </tr>
            </thead>
            <tbody>
              {Object.entries(LIMIT_LABELS).map(([name, label]) => (
                <tr key={name} className="border-t border-line">
                  <th scope="row" className="py-1 pr-3 font-normal">
                    {label}
                  </th>
                  <td className="py-1 pr-3">{denials.get(name)?.users ?? 0}人</td>
                  <td className="py-1">{denials.get(name)?.user_days ?? 0}日</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="text-xs text-muted">
            上限に当たった人は、1日1回だけ数えます（同じ日に何度当たっても1）。作り直しの回数を有料で足すかを
            決める材料です。作り直しが上限に当たっても、直した質問票は夜の処理であなたのAIに反映します。
          </p>
        </Card>
      </section>

      {days.length === 0 ? (
        <Alert>直近{LIST_DAYS}日の会話はありません。</Alert>
      ) : (
        <ul className="space-y-2" aria-label="日ごとの集計">
          {days.slice(0, LIST_DAYS).map((row) => (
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
                    label="1会話あたり"
                    value={
                      row.done + row.failed > 0
                        ? formatUsd(estimateUsd(row) / (row.done + row.failed))
                        : "—"
                    }
                  />
                  <Stat
                    label="1人あたり"
                    value={
                      activeUsers.get(row.run_date)
                        ? formatUsd(estimateUsd(row) / (activeUsers.get(row.run_date) ?? 1))
                        : "—"
                    }
                    note="利用中の人"
                  />
                  <Stat label="キャッシュ" value={percent(cacheReadShare(row))} />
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
