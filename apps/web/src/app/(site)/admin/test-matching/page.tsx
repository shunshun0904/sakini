import Link from "next/link";
import { SERVICE_PHASE_LABELS, toServicePhase } from "@sakini/shared";
import { Card, PageTitle } from "@/components/ui/card";
import { requireOperatorPage } from "@/lib/admin-page";
import { formatDateTime } from "@/lib/format";
import { RemoveTesterButton, TestMatchingSwitch, TesterForm } from "./test-matching-form";

/** 架空の利用者を作る上限（create_test_agent の既定。設計判断 139） */
const TEST_AGENT_LIMIT = 100;

const number = (value: number) => value.toLocaleString("ja-JP");

/** しばらく開いていないとみなす境目（いまから days 日前。毎晩の候補の決まりと同じ日数） */
function inactiveCutoff(days: number): number {
  return new Date().getTime() - days * 24 * 60 * 60 * 1000;
}

/**
 * 挙動テスト（設計判断 141）：事前登録の間に、架空の利用者とテスト用アカウントのあいだだけで、
 * 毎晩の AIマッチングを動かす。入り切り・テスト用アカウントの指定・テストの結果を、ここで見る
 */
export default async function TestMatchingPage() {
  const { admin } = await requireOperatorPage();

  const [{ data: settings, error: settingsError }, { data: accounts, error: accountsError }] =
    await Promise.all([
      admin
        .from("service_settings")
        .select("key, value, updated_at")
        .in("key", ["service_phase", "test_matching", "matching_inactive_days"]),
      admin.from("review_accounts").select("user_id, role").in("role", ["counterpart", "tester"]),
    ]);
  if (settingsError) throw settingsError;
  if (accountsError) throw accountsError;

  const setting = (key: string) => settings?.find((row) => row.key === key);
  const phase = toServicePhase(setting("service_phase")?.value);
  const testSwitch = setting("test_matching");
  const enabled = testSwitch?.value === true;
  const inactiveDays = Number(setting("matching_inactive_days")?.value ?? 7);

  const agentIds = (accounts ?? []).filter((a) => a.role === "counterpart").map((a) => a.user_id);
  const testerIds = (accounts ?? []).filter((a) => a.role === "tester").map((a) => a.user_id);
  const ids = [...agentIds, ...testerIds];

  const sessions = (status: "done" | "queued" | "failed") =>
    admin
      .from("agent_sessions")
      .select("id", { count: "exact", head: true })
      .in("user_a", ids)
      .eq("status", status);
  const proposals = (status: "pending" | "accepted" | "declined" | "expired") =>
    admin
      .from("proposals")
      .select("id", { count: "exact", head: true })
      .in("user_id", ids)
      .eq("status", status);
  const [testers, emails, done, queued, failed, pending, accepted, declined, expired, matches] =
    await Promise.all([
      admin
        .from("profiles")
        .select("user_id, display_name, age_verified_at, last_active_at, status")
        .in("user_id", testerIds),
      testerIds.length > 0
        ? admin.rpc("get_user_emails", { p_user_ids: testerIds })
        : Promise.resolve({ data: [], error: null }),
      sessions("done"),
      sessions("queued"),
      sessions("failed"),
      proposals("pending"),
      proposals("accepted"),
      proposals("declined"),
      proposals("expired"),
      admin.from("matches").select("id", { count: "exact", head: true }).in("user_a", ids),
    ]);
  if (testers.error) throw testers.error;
  if (emails.error) throw emails.error;

  const emailOf = new Map((emails.data ?? []).map((row) => [row.user_id, row.email]));
  const inactiveSince = inactiveCutoff(inactiveDays);

  return (
    <div className="space-y-6">
      <PageTitle
        title="挙動テスト"
        lead="事前登録の間に、架空の利用者とテスト用アカウントのあいだだけで、毎晩1時の AIマッチングを動かします。本物の利用者には何もしません（テストの対象とも組みません）。"
      />

      <Card className="space-y-3">
        <div className="flex flex-wrap items-baseline justify-between gap-3">
          <h2 className="font-bold">毎晩の AIマッチング（挙動テスト）</h2>
          <span
            className={`rounded-full px-3 py-1 text-xs font-bold ${enabled ? "bg-brand text-white" : "bg-brand-soft text-brand-strong"}`}
          >
            {enabled ? "オン" : "オフ"}
          </span>
        </div>
        {phase === "prelaunch" ? (
          <p className="text-sm">
            オンの間は、毎晩1時に、架空の利用者どうしと、架空の利用者とテスト用アカウントのあいだで
            AIマッチングを作り、AI
            どうしが数日かけて話します（発言は、その日の朝から夜にかけて少しずつ見えます。設計判断
            197）。架空の利用者は、「いいね」を受け付け始めたAIマッチングに、次の晩に自動で返事をします（「いいね」約6割・「見送る」約4割）。
          </p>
        ) : (
          <p className="text-sm font-bold text-warn">
            いまは「{SERVICE_PHASE_LABELS[phase].title}
            」のため、オンでも動きません（挙動テストは事前登録の間だけ動きます）。
          </p>
        )}
        <p className="text-xs text-muted">
          Claude の費用は、架空どうしの1組（数晩の会話）で 約 $0.007 の見込みです（2026-12-13
          の晩の本番の記録から。発言の考える量が high
          のとき）。同じ2人は1回しか話さないので、作ってから14日たった架空の利用者を1日2人まで入れ替えて、新しい組を足します（設計判断
          227。入れ替えた後は1晩 約 $0.12
          の見込み）。会話の中身と費用は「バッチと費用」で見られます。
        </p>
        <TestMatchingSwitch enabled={enabled} />
        {testSwitch?.updated_at ? (
          <p className="text-xs text-muted">
            最後に切り替えた日時：{formatDateTime(testSwitch.updated_at)}
          </p>
        ) : null}
      </Card>

      <Card className="space-y-2">
        <h2 className="font-bold">架空の利用者</h2>
        <p className="tabular-nums">
          <strong className="text-lg">{number(agentIds.length)}</strong> / {TEST_AGENT_LIMIT}人
        </p>
        <p className="text-xs text-muted">
          DB の定期実行が、日本時間の偶数時の5分に1人ずつ作ります（設計判断
          139）。アプリを開かないので、しばらく開いていない人を外す決まりは当てません。作ってから14日たった人は、日本時間の11:35に古い順に1日2人まで消して入れ替えます（会話中の人と、テスト用アカウントと会話・ブロック・通報のある人は消しません。消した人の会話は、下のテストの結果からも消えます。設計判断
          227）。
        </p>
      </Card>

      <Card className="space-y-4">
        <div>
          <h2 className="font-bold">テスト用アカウント</h2>
          <p className="mt-1 text-xs text-muted">
            オーナーが別のメールアドレスで登録したアカウントを指定します。年齢確認の承認まで済ませると、架空の利用者との
            AIマッチングが届きます。指定したアカウントは、本物の利用者の人数・指標から外れます。
          </p>
        </div>
        {(testers.data ?? []).length === 0 ? (
          <p className="text-sm text-muted">まだ指定していません。</p>
        ) : (
          <ul className="divide-y divide-line">
            {(testers.data ?? []).map((tester) => {
              const notVerified = !tester.age_verified_at;
              const inactive =
                !tester.last_active_at || new Date(tester.last_active_at).getTime() < inactiveSince;
              return (
                <li key={tester.user_id} className="flex flex-wrap items-start gap-3 py-3">
                  <div className="min-w-0 flex-1 space-y-0.5 text-sm">
                    <p className="font-bold">{tester.display_name || "（名前がまだです）"}</p>
                    <p className="break-all text-muted">{emailOf.get(tester.user_id) ?? ""}</p>
                    <p className="text-xs text-muted">
                      最後に開いた日時：
                      {tester.last_active_at ? formatDateTime(tester.last_active_at) : "—"}
                    </p>
                    {notVerified ? (
                      <p className="text-xs font-bold text-warn">
                        年齢確認の承認が済むまで、AIマッチングの対象になりません。
                      </p>
                    ) : null}
                    {tester.status !== "active" ? (
                      <p className="text-xs font-bold text-warn">
                        利用中でないため、AIマッチングの対象になりません。
                      </p>
                    ) : null}
                    {!notVerified && inactive ? (
                      <p className="text-xs font-bold text-warn">
                        {inactiveDays}日間開いていないため、AIマッチングの対象から外れています。
                      </p>
                    ) : null}
                  </div>
                  <RemoveTesterButton
                    userId={tester.user_id}
                    name={tester.display_name || "このアカウント"}
                  />
                </li>
              );
            })}
          </ul>
        )}
        <TesterForm />
      </Card>

      <Card className="space-y-3">
        <h2 className="font-bold">テストの結果</h2>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
          <dt className="text-muted">AIどうしの会話</dt>
          <dd className="tabular-nums">
            済み {number(done.count ?? 0)}・待ち {number(queued.count ?? 0)}・失敗{" "}
            {number(failed.count ?? 0)}
          </dd>
          <dt className="text-muted">AIマッチング</dt>
          <dd className="tabular-nums">
            返事待ち {number(pending.count ?? 0)}・いいね {number(accepted.count ?? 0)}・見送る{" "}
            {number(declined.count ?? 0)}・期限切れ {number(expired.count ?? 0)}
          </dd>
          <dt className="text-muted">本マッチング</dt>
          <dd className="tabular-nums">{number(matches.count ?? 0)}組</dd>
        </dl>
        <p className="text-xs text-muted">
          会話の中身と Claude の費用は
          <Link href="/admin/sessions" className="mx-1 text-brand-strong underline">
            バッチと費用
          </Link>
          、AI の話し方と判定の点数は
          <Link href="/admin/agents" className="mx-1 text-brand-strong underline">
            AIの様子
          </Link>
          で見られます。
        </p>
      </Card>

      <Card className="space-y-2">
        <h2 className="font-bold">終えるとき（事前登録の告知の前に必ず）</h2>
        <ol className="list-decimal space-y-1 pl-5 text-sm">
          <li>
            Supabase の SQL エディタで <code>select public.cleanup_test_agents();</code>{" "}
            を実行します。架空の利用者を全員消し、作成と入れ替えの定期実行を外し、挙動テストもオフにします。
          </li>
          <li>テスト用アカウントは、アプリか Web で退会して消します。</li>
        </ol>
      </Card>
    </div>
  );
}
