import { MESSAGE_CAUTION_LABELS } from "@sakini/shared";
import { Alert } from "@/components/ui/alert";
import { Card, PageTitle } from "@/components/ui/card";
import { requireOperatorPage } from "@/lib/admin-page";
import { formatDateTime } from "@/lib/format";
import { CautionButtons } from "./caution-buttons";
import { recordOperatorAction } from "@/lib/audit";

const DECISION_LABELS = { ok: "問題なし", hidden: "非表示にした" } as const;

/**
 * 注意が出たメッセージ（設計判断 79）。お金・投資の話、番号・書類の聞き出し、対価を伴う交際の誘い、外部への誘導を含み、受け取った方に注意を出したもの。
 * 運営が確かめていないものを先に出す。読むのは、同意画面のメッセージの確認への同意の範囲（設計判断 77）
 */
export default async function MessageCautionsPage() {
  const { admin, operator } = await requireOperatorPage();
  const { data: messages, error } = await admin
    .from("messages")
    .select(
      "id, match_id, sender_id, body, caution, created_at, hidden_at, message_caution_reviews(decision, reviewed_at)",
    )
    .not("caution", "is", null)
    .order("created_at", { ascending: false })
    .limit(100);
  if (error) throw error;

  const rows = (messages ?? []).map((m) => ({ ...m, review: m.message_caution_reviews }));
  // 注意のメッセージ（本文）を見たことを残す（設計判断 85）
  await recordOperatorAction(admin, operator.id, {
    action: "view_message_cautions",
    detail: { count: rows.length },
  });
  const open = rows.filter((m) => !m.review && m.hidden_at === null);
  const done = rows.filter((m) => m.review || m.hidden_at !== null);

  const ids = [...new Set(rows.map((m) => m.sender_id))];
  const hiddenIds = rows.filter((m) => m.hidden_at !== null).map((m) => m.id);
  const [profilesResult, originalsResult] = await Promise.all([
    ids.length > 0
      ? admin.from("profiles").select("user_id, display_name").in("user_id", ids)
      : Promise.resolve({ data: [], error: null }),
    hiddenIds.length > 0
      ? admin
          .from("hidden_messages")
          .select("message_id, original_body")
          .in("message_id", hiddenIds)
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (profilesResult.error) throw profilesResult.error;
  if (originalsResult.error) throw originalsResult.error;
  const names = new Map(
    (profilesResult.data ?? []).map((p) => [p.user_id, p.display_name ?? "（未設定）"]),
  );
  const originals = new Map(
    (originalsResult.data ?? []).map((o) => [o.message_id, o.original_body]),
  );

  function MessageCard({ m }: { m: (typeof rows)[number] }) {
    return (
      <Card className={`space-y-2 ${m.review || m.hidden_at ? "" : "border-warn/40"}`}>
        <div className="flex items-center justify-between gap-3">
          <p className="font-bold">{m.caution ? MESSAGE_CAUTION_LABELS[m.caution] : ""}</p>
          <span className="text-xs text-muted">
            {m.review
              ? DECISION_LABELS[m.review.decision as keyof typeof DECISION_LABELS]
              : m.hidden_at
                ? "非表示中"
                : "未確認"}
          </span>
        </div>
        <p className="text-xs text-muted">
          {formatDateTime(m.created_at)}・送った人：{names.get(m.sender_id) ?? "退会した利用者"}
          <span className="block break-all">{m.sender_id}</span>
        </p>
        <p className="whitespace-pre-wrap break-words rounded-xl bg-canvas p-3 text-sm">
          {m.hidden_at ? (originals.get(m.id) ?? m.body) : m.body}
        </p>
        {!m.review && m.hidden_at === null ? <CautionButtons messageId={m.id} /> : null}
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      <PageTitle
        title="注意のメッセージ"
        lead="お金・投資・副業の話、番号・書類の聞き出し、対価を伴う交際（パパ活など）の誘い、外部への誘導を含み、受け取った方に注意を出したメッセージです。詐欺や勧誘、規約で禁じた誘いに当たるものは非表示にし、必要なら通報の一覧から利用停止にします。"
      />
      {open.length === 0 ? (
        <Alert tone="ok">確かめていないメッセージはありません。</Alert>
      ) : (
        <ul className="space-y-3" aria-label="確かめていないメッセージ">
          {open.map((m) => (
            <li key={m.id}>
              <MessageCard m={m} />
            </li>
          ))}
        </ul>
      )}
      {done.length > 0 ? (
        <section className="space-y-3" aria-labelledby="done-heading">
          <h2 id="done-heading" className="text-lg font-bold">
            確かめたもの
          </h2>
          <ul className="space-y-3">
            {done.map((m) => (
              <li key={m.id}>
                <MessageCard m={m} />
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
