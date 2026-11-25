import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { ConversationLog, toReasons } from "@/components/conversation-log";
import { Card, PageTitle } from "@/components/ui/card";
import { requireOperatorPage } from "@/lib/admin-page";
import { formatDateTime } from "@/lib/format";
import { recordOperatorAction } from "@/lib/audit";

/** エージェント同士の会話ログと双方の判定（品質の確認と研究開発のため） */
export default async function SessionDetailPage(props: PageProps<"/admin/sessions/[id]">) {
  const { admin, operator } = await requireOperatorPage();
  const { id } = await props.params;
  if (!z.uuid().safeParse(id).success) notFound();

  const { data: session, error } = await admin
    .from("agent_sessions")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  if (error) throw error;
  if (!session) notFound();
  // AIどうしの会話を見たことを残す（設計判断 85）
  await recordOperatorAction(admin, operator.id, {
    action: "view_session",
    targetType: "agent_session",
    targetId: session.id,
  });

  const [messagesResult, judgmentsResult, profilesResult] = await Promise.all([
    admin
      .from("agent_messages")
      .select("turn, speaker, content")
      .eq("session_id", id)
      .order("turn"),
    admin.from("agent_judgments").select("side, decision, score, reasons").eq("session_id", id),
    admin
      .from("profiles")
      .select("user_id, display_name")
      .in("user_id", [session.user_a, session.user_b]),
  ]);
  if (messagesResult.error) throw messagesResult.error;
  if (judgmentsResult.error) throw judgmentsResult.error;

  const names = new Map(
    (profilesResult.data ?? []).map((p) => [p.user_id, p.display_name ?? "（未設定）"]),
  );
  const nameA = names.get(session.user_a) ?? "退会した利用者";
  const nameB = names.get(session.user_b) ?? "退会した利用者";

  return (
    <div className="space-y-6">
      <PageTitle
        title={`${nameA} × ${nameB}`}
        lead={`${session.run_date}・${session.engine_name} ${session.engine_version}・${session.status}`}
      />

      <div className="grid gap-3 sm:grid-cols-2">
        {(["a", "b"] as const).map((side) => {
          const j = (judgmentsResult.data ?? []).find((x) => x.side === side);
          return (
            <Card key={side} className="space-y-2">
              <p className="font-bold">
                {side === "a" ? nameA : nameB} 側の判定：
                {j ? `${j.decision.toUpperCase()}（${Number(j.score).toFixed(2)}）` : "なし"}
              </p>
              {j ? (
                <ul className="list-disc space-y-1 pl-5 text-sm">
                  {toReasons(j.reasons).map((r) => (
                    <li key={r}>{r}</li>
                  ))}
                </ul>
              ) : null}
            </Card>
          );
        })}
      </div>

      <Card className="space-y-4">
        <p className="font-bold">会話ログ</p>
        <ConversationLog
          messages={messagesResult.data ?? []}
          mySide={null}
          labels={{ a: `${nameA}のエージェント`, b: `${nameB}のエージェント` }}
        />
      </Card>

      <Card className="space-y-2 text-sm">
        <p className="font-bold">記録</p>
        <pre className="overflow-x-auto rounded-xl bg-canvas p-3 text-xs">
          {JSON.stringify(session.token_usage, null, 2)}
        </pre>
        <p className="text-muted">
          試行 {session.attempt}回
          {session.started_at ? `・開始 ${formatDateTime(session.started_at)}` : ""}
          {session.finished_at ? `・終了 ${formatDateTime(session.finished_at)}` : ""}
          {session.error ? `・エラー：${session.error}` : ""}
        </p>
      </Card>

      <Link
        href={`/admin/sessions?date=${session.run_date}`}
        className="inline-block text-sm underline"
      >
        この日の一覧へ戻る
      </Link>
    </div>
  );
}
