import { AI_CHAT_TEXT, type AiChatTurn } from "@sakini/shared";
import { AiReport } from "@/components/ai-report";

/**
 * AIとの会話（設計判断 190）の質問と返事。吹き出しは AIどうしの会話（ConversationLog）と同じ見た目で、
 * 自分の側を右に出す（話す人は自分の質問、持ち主は自分の AI の返事が右）。
 * 返事ごとに「この返事を報告する」を置く（AI が作った内容の報告。設計判断 74）。
 * 返事を作っている間は「返事を作っています…」を出す
 */
export function AiChatTurnList({
  turns,
  questionLabel,
  answerLabel,
  mine,
  label,
  live = false,
}: {
  turns: readonly AiChatTurn[];
  questionLabel: string;
  answerLabel: string;
  /** 右に出す自分の側 */
  mine: "question" | "answer";
  /** 一覧の名前（読み上げ） */
  label: string;
  /** 返事が届いたら読み上げる（話す欄） */
  live?: boolean;
}) {
  const answerRight = mine === "answer";
  return (
    <ol className="space-y-3" aria-label={label} aria-live={live ? "polite" : undefined}>
      {turns.map((turn) => (
        <li key={turn.id} className="space-y-3">
          <Bubble right={!answerRight} label={questionLabel}>
            {turn.question}
          </Bubble>
          {turn.answer !== null ? (
            <>
              <Bubble right={answerRight} label={answerLabel}>
                {turn.answer}
              </Bubble>
              <div className={answerRight ? "text-right" : ""}>
                <AiReport
                  target={{ source: "ai_chat", turnId: turn.id }}
                  label={AI_CHAT_TEXT.reportAnswer}
                />
              </div>
            </>
          ) : (
            <Bubble right={answerRight} label={answerLabel} pending>
              {AI_CHAT_TEXT.replying}
            </Bubble>
          )}
        </li>
      ))}
    </ol>
  );
}

function Bubble({
  right,
  label,
  pending = false,
  children,
}: {
  right: boolean;
  label: string;
  pending?: boolean;
  children: string;
}) {
  return (
    <div className={`flex ${right ? "justify-end" : "justify-start"}`}>
      <div className={`max-w-[85%] space-y-1 ${right ? "text-right" : "text-left"}`}>
        <p className="text-xs text-muted">{label}</p>
        <p
          className={`whitespace-pre-line rounded-2xl px-4 py-2 text-left text-sm leading-relaxed ${
            right ? "rounded-br-md bg-brand-soft" : "rounded-bl-md border border-line bg-surface"
          } ${pending ? "animate-pulse text-muted" : ""}`}
        >
          {children}
        </p>
      </div>
    </div>
  );
}
