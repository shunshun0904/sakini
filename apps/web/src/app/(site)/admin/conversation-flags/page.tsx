import Link from "next/link";
import {
  CONVERSATION_FLAG_LABELS,
  NOTIFY_ONLY_CONVERSATION_FLAGS,
  type ConversationFlagCategory,
} from "@sakini/shared";
import { Alert } from "@/components/ui/alert";
import { Card, PageTitle } from "@/components/ui/card";
import { requireOperatorPage } from "@/lib/admin-page";
import { recordOperatorAction } from "@/lib/audit";
import { formatDateTime } from "@/lib/format";
import { FlagButtons } from "./flag-buttons";

const STATUS_LABELS = { open: "未対応", resolved: "対応済み", dismissed: "問題なし" } as const;

/**
 * 並べる順：未対応を先に、その中で18歳未満の疑いを先に、知らせるだけの勧誘の前ぶれを後に
 * （同じ順位の中は新しい順のまま）
 */
function rank(flag: { status: string; category: ConversationFlagCategory }): number {
  const order =
    flag.category === "minor" ? 0 : NOTIFY_ONLY_CONVERSATION_FLAGS.has(flag.category) ? 2 : 1;
  return (flag.status === "open" ? 0 : 3) + order;
}

/**
 * 会話の不適切な内容（設計判断 101）。日次バッチの判定の AI が、相手の AI の発言から見つけたもの。
 * 発言した AI の本人に結び付けている。見つかった会話からは提案を作っていない。
 * ただし勧誘の前ぶれ（設計判断 104）は知らせるだけで、提案は止めていない
 */
export default async function ConversationFlagsPage() {
  const { admin, operator } = await requireOperatorPage();
  const { data, error } = await admin
    .from("conversation_flags")
    .select("id, session_id, flagged_user_id, speaker, category, excerpt, status, created_at")
    .order("status")
    .order("created_at", { ascending: false })
    .limit(100);
  if (error) throw error;
  const flags = [...(data ?? [])].sort((a, b) => rank(a) - rank(b));
  // AIどうしの会話の一部を見たことを残す（設計判断 85）
  await recordOperatorAction(admin, operator.id, { action: "view_conversation_flags" });

  const ids = [...new Set(flags.map((f) => f.flagged_user_id))];
  const { data: profiles } =
    ids.length > 0
      ? await admin.from("profiles").select("user_id, display_name, status").in("user_id", ids)
      : { data: [] };
  const people = new Map((profiles ?? []).map((p) => [p.user_id, p]));

  return (
    <div className="space-y-6">
      <PageTitle
        title="会話の不適切な内容"
        lead="毎晩の判定の AI が、AIどうしの会話の相手の AI の発言から見つけた、会話に出るべきでない内容（勧誘・売り込み、差別、性的な内容、攻撃的な言い方、18歳未満の疑い）です。見つかった会話からは提案を作っていません。ただし勧誘の前ぶれ（まだ誘ってはいないが、勧誘につながりやすい話。副業や投資の勉強会を主宰している など）は知らせるだけで、提案は止めていません。発言はその人の AI の設定（質問票の回答）から来ているので、問題があれば利用停止を検討してください。"
      />
      {flags.length === 0 ? (
        <Alert tone="ok">見つかった内容はありません。</Alert>
      ) : (
        <ul className="space-y-3">
          {flags.map((f) => {
            const person = people.get(f.flagged_user_id);
            const name = person?.display_name ?? "（未設定）";
            const gone = !person || person.status === "deleted";
            const urgent = f.status === "open" && f.category === "minor";
            const notifyOnly = NOTIFY_ONLY_CONVERSATION_FLAGS.has(f.category);
            return (
              <li key={f.id}>
                <Card
                  className={`space-y-2 ${f.status === "open" ? "border-danger/40" : ""} ${urgent ? "border-2" : ""}`}
                >
                  <div className="flex items-center justify-between gap-3">
                    <p className={`font-bold ${urgent ? "text-danger" : ""}`}>
                      {CONVERSATION_FLAG_LABELS[f.category]}
                    </p>
                    <span className="text-xs text-muted">{STATUS_LABELS[f.status]}</span>
                  </div>
                  {notifyOnly ? (
                    <p className="text-xs text-muted">
                      知らせるだけの種類です（この内容では提案を止めていません）。勧誘のために使っていそうなら、利用停止を検討してください。
                    </p>
                  ) : null}
                  <p className="text-xs text-muted">
                    {formatDateTime(f.created_at)}・発言した AI の本人：
                    {gone ? "退会した利用者" : name}（{f.speaker.toUpperCase()} の側）
                    {person?.status === "banned" ? "・利用停止中" : ""}
                  </p>
                  <pre className="whitespace-pre-wrap break-words rounded-xl bg-canvas p-3 font-sans text-sm">
                    {f.excerpt}
                  </pre>
                  <Link href={`/admin/sessions/${f.session_id}`} className="text-sm underline">
                    この会話のページを見る
                  </Link>
                  {f.status === "open" ? (
                    <FlagButtons
                      flagId={f.id}
                      flaggedName={name}
                      canSuspend={!gone && person?.status !== "banned"}
                    />
                  ) : null}
                </Card>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
