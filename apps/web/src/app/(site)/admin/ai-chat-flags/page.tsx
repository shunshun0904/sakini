import { CONVERSATION_FLAG_LABELS, NOTIFY_ONLY_CONVERSATION_FLAGS } from "@sakini/shared";
import { Alert } from "@/components/ui/alert";
import { Card, PageTitle } from "@/components/ui/card";
import { flagRank, jstDayStart } from "@/lib/admin-flags";
import { requireOperatorPage } from "@/lib/admin-page";
import { recordOperatorAction } from "@/lib/audit";
import { formatDateTime } from "@/lib/format";
import { FlagButtons } from "../conversation-flags/flag-buttons";
import { AiChatSwitch } from "./ai-chat-switch";

const STATUS_LABELS = { open: "未対応", resolved: "対応済み", dismissed: "問題なし" } as const;

/** 上限の設定（service_settings。既定は 20261204170000_ai_chats.sql） */
const LIMIT_SETTINGS = [
  { key: "ai_chat_turns_per_day", label: "1人のお相手のAIと1日に話せる回数", unit: "回" },
  { key: "ai_chat_people_per_day", label: "1日に話せるお相手の人数", unit: "人" },
  { key: "ai_chat_daily_token_limit", label: "全員の分を合わせた1日のトークンの上限", unit: "" },
] as const;

const number = (value: number) => value.toLocaleString("ja-JP");

/**
 * AIとの会話（設計判断 190）の運営の画面。全体のスイッチと上限、話す人の質問に見つかった内容（返事を作る AI が
 * 同じ呼び出しで確かめたもの）。見つかった質問と AI の返事は、AI の持ち主には見せていない（勧誘の前ぶれを除く）
 */
export default async function AiChatFlagsPage() {
  const { admin, operator } = await requireOperatorPage();
  const [settingsResult, flagsResult, repliesResult] = await Promise.all([
    admin
      .from("service_settings")
      .select("key, value, updated_at")
      .in("key", ["ai_chat_enabled", ...LIMIT_SETTINGS.map((s) => s.key)]),
    admin
      .from("ai_chat_flags")
      .select("id, turn_id, flagged_user_id, category, excerpt, status, created_at")
      .order("status")
      .order("created_at", { ascending: false })
      .limit(100),
    // 今日（日本時間）の返事の数（1日の上限は日本時間の0時に戻る）
    admin
      .from("ai_chat_turns")
      .select("id", { count: "exact", head: true })
      .gte("answered_at", jstDayStart()),
  ]);
  if (settingsResult.error) throw settingsResult.error;
  if (flagsResult.error) throw flagsResult.error;
  if (repliesResult.error) throw repliesResult.error;

  const setting = (key: string) => settingsResult.data?.find((row) => row.key === key);
  const enabledSetting = setting("ai_chat_enabled");
  const enabled = enabledSetting?.value === true;
  // 未対応・18歳未満の疑いを先に（lib/admin-flags.ts）
  const flags = [...(flagsResult.data ?? [])].sort((a, b) => flagRank(a) - flagRank(b));
  // 話す人の質問と AI の返事を見たことを残す（設計判断 85）
  await recordOperatorAction(admin, operator.id, { action: "view_ai_chat_flags" });

  const userIds = [...new Set(flags.map((f) => f.flagged_user_id))];
  const turnIds = flags.flatMap((f) => (f.turn_id !== null ? [f.turn_id] : []));
  const [{ data: profiles }, { data: turns }] = await Promise.all([
    userIds.length > 0
      ? admin.from("profiles").select("user_id, display_name, status").in("user_id", userIds)
      : Promise.resolve({ data: [] }),
    turnIds.length > 0
      ? admin.from("ai_chat_turns").select("id, question, answer").in("id", turnIds)
      : Promise.resolve({ data: [] }),
  ]);
  const people = new Map((profiles ?? []).map((p) => [p.user_id, p]));
  const turnById = new Map((turns ?? []).map((t) => [t.id, t]));

  return (
    <div className="space-y-6">
      <PageTitle
        title="AIとの会話の確かめ"
        lead="AIマッチングの提案を受けた人（話す人）は、返事をする前に、お相手のAIに質問できます。ここでは、全体のスイッチと上限を確かめ、話す人の質問に、返事を作るAIが見つけた内容（勧誘・売り込み、差別、性的な内容、攻撃的な言い方、18歳未満の疑い、勧誘の前ぶれ）に対応します。見つかった質問とAIの返事は、AIの持ち主には見せていません（勧誘の前ぶれだけは見せています）。質問した本人に問題があれば、利用停止を検討してください。"
      />

      <Card className="space-y-3">
        <h2 className="font-bold">全体のスイッチ</h2>
        <p className="text-sm">
          いまの状態：
          <span className="font-bold">{enabled ? "使える" : "止めている"}</span>
          {enabledSetting?.updated_at ? (
            <span className="ml-2 text-xs text-muted">
              （最後に変えた日時：{formatDateTime(enabledSetting.updated_at)}）
            </span>
          ) : null}
        </p>
        <ul className="space-y-1 text-sm">
          {LIMIT_SETTINGS.map((s) => {
            const value = Number(setting(s.key)?.value);
            return (
              <li key={s.key}>
                {s.label}：
                <span className="font-bold">
                  {Number.isFinite(value) ? `${number(value)}${s.unit}` : "（未設定）"}
                </span>
              </li>
            );
          })}
          <li>
            今日（日本時間）の返事：
            <span className="font-bold">{number(repliesResult.count ?? 0)}件</span>
          </li>
        </ul>
        <p className="text-xs text-muted">
          上限を変えるときは、service_settings の値を変えます（docs/deployment.md
          の「AIとの会話」）。
        </p>
        <AiChatSwitch enabled={enabled} />
      </Card>

      {flags.length === 0 ? (
        <Alert tone="ok">見つかった内容はありません。</Alert>
      ) : (
        <ul className="space-y-3">
          {flags.map((f) => {
            const person = people.get(f.flagged_user_id);
            const name = person?.display_name ?? "（未設定）";
            const gone = !person || person.status === "deleted";
            const urgent = f.status === "open" && f.category === "minor";
            const turn = f.turn_id !== null ? turnById.get(f.turn_id) : undefined;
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
                  {NOTIFY_ONLY_CONVERSATION_FLAGS.has(f.category) ? (
                    <p className="text-xs text-muted">
                      知らせるだけの種類です（この質問と返事は、AIの持ち主にも見せています）。勧誘のために使っていそうなら、利用停止を検討してください。
                    </p>
                  ) : null}
                  <p className="text-xs text-muted">
                    {formatDateTime(f.created_at)}・質問した人：{gone ? "退会した利用者" : name}
                    {person?.status === "banned" ? "・利用停止中" : ""}
                  </p>
                  <p className="text-xs font-bold text-muted">質問</p>
                  <pre className="whitespace-pre-wrap break-words rounded-xl bg-canvas p-3 font-sans text-sm">
                    {turn?.question ?? f.excerpt}
                  </pre>
                  {turn?.answer ? (
                    <>
                      <p className="text-xs font-bold text-muted">AIの返事</p>
                      <pre className="whitespace-pre-wrap break-words rounded-xl bg-canvas p-3 font-sans text-sm">
                        {turn.answer}
                      </pre>
                    </>
                  ) : null}
                  {f.status === "open" ? (
                    <FlagButtons
                      flagId={f.id}
                      flaggedName={name}
                      canSuspend={!gone && person?.status !== "banned"}
                      kind="ai_chat"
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
