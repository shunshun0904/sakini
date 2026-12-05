import Link from "next/link";
import { notFound } from "next/navigation";
import { CONVERSATION_FLAG_LABELS, formatJstMoment } from "@sakini/shared";
import { z } from "zod";
import { ConversationLog, toReasons } from "@/components/conversation-log";
import { Card, PageTitle } from "@/components/ui/card";
import { requireOperatorPage } from "@/lib/admin-page";
import { formatDateTime } from "@/lib/format";
import { recordOperatorAction } from "@/lib/audit";

const FLAG_STATUS_LABELS = { open: "未対応", resolved: "対応済み", dismissed: "問題なし" } as const;

/** 数晩の会話を終えた理由（agent_sessions.ended_reason。本人には見せない。設計判断 197） */
const ENDED_REASON_LABELS: Record<string, string> = {
  completed: "話し終えた",
  matched: "本マッチングになった",
  blocked: "ブロックされた",
  unavailable: "利用停止・退会など",
  failed: "発言を作れなかった",
  flagged: "不適切な内容が見つかった",
};

/** 本人に見せる時刻の印（見せない発言・まだ見せていない発言・判定だけに付ける） */
function visibilityNote(visibleAt: string | null, now: Date): string | null {
  if (visibleAt === null) return "本人には見せない（安全の確かめで止めた晩）";
  return new Date(visibleAt).getTime() > now.getTime()
    ? `${formatJstMoment(visibleAt)}から本人に見える`
    : null;
}

/**
 * エージェント同士の会話ログと双方の判定（品質の確認と研究開発のため）。
 * 数晩の会話（設計判断 197）は日ごとに区切り、本人にまだ見せていない・見せない発言と判定に印を付ける
 */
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

  const [messagesResult, judgmentsResult, profilesResult, flagsResult] = await Promise.all([
    admin
      .from("agent_messages")
      .select("turn, speaker, content, day, visible_at")
      .eq("session_id", id)
      .order("turn"),
    admin
      .from("agent_judgments")
      .select("side, decision, score, reasons, visible_at")
      .eq("session_id", id),
    admin
      .from("profiles")
      .select("user_id, display_name")
      .in("user_id", [session.user_a, session.user_b]),
    // 判定の AI が見つけた不適切な内容（設計判断 101）
    admin
      .from("conversation_flags")
      .select("id, speaker, category, excerpt, status")
      .eq("session_id", id)
      .order("created_at"),
  ]);
  if (messagesResult.error) throw messagesResult.error;
  if (judgmentsResult.error) throw judgmentsResult.error;
  if (flagsResult.error) throw flagsResult.error;
  const flags = flagsResult.data ?? [];

  const names = new Map(
    (profilesResult.data ?? []).map((p) => [p.user_id, p.display_name ?? "（未設定）"]),
  );
  const nameA = names.get(session.user_a) ?? "退会した利用者";
  const nameB = names.get(session.user_b) ?? "退会した利用者";
  // 数晩の会話か（前の流れの会話は、1晩の発言の数を持たない）
  const multiDay = session.turns_per_day !== null;
  const now = new Date();
  const messages = (messagesResult.data ?? []).map((m) => ({
    ...m,
    note: multiDay ? visibilityNote(m.visible_at, now) : null,
  }));
  const talkLabel = multiDay
    ? `・${session.days_done}／${session.talk_days}晩${
        session.ended_reason
          ? `（${ENDED_REASON_LABELS[session.ended_reason] ?? session.ended_reason}）`
          : ""
      }`
    : "";

  return (
    <div className="space-y-6">
      <PageTitle
        title={`${nameA} × ${nameB}`}
        lead={`${session.run_date}・${session.engine_name} ${session.engine_version}・${session.status}${talkLabel}`}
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
              {j && multiDay && visibilityNote(j.visible_at, now) ? (
                <p className="text-xs font-bold text-warn">{visibilityNote(j.visible_at, now)}</p>
              ) : null}
            </Card>
          );
        })}
      </div>

      {flags.length > 0 ? (
        <Card className="space-y-2 border-danger/40">
          <p className="font-bold">判定の AI が見つけた不適切な内容</p>
          <ul className="space-y-1 text-sm">
            {flags.map((f) => (
              <li key={f.id}>
                {CONVERSATION_FLAG_LABELS[f.category]}（{f.speaker === "a" ? nameA : nameB}
                のエージェント）：「{f.excerpt}」・{FLAG_STATUS_LABELS[f.status]}
              </li>
            ))}
          </ul>
          <Link href="/admin/conversation-flags" className="inline-block text-sm underline">
            会話の不適切な内容の一覧で対応する
          </Link>
        </Card>
      ) : null}

      <Card className="space-y-4">
        <p className="font-bold">会話ログ</p>
        <ConversationLog
          messages={messages}
          mySide={null}
          labels={{ a: `${nameA}のエージェント`, b: `${nameB}のエージェント` }}
          byDay={multiDay}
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
