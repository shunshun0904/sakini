type LogMessage = { turn: number; speaker: "a" | "b"; content: string };

/**
 * エージェント同士の会話ログ。mySide の発言を右側に出す（運営の画面では null で左右を a / b に固定）。
 */
export function ConversationLog({
  messages,
  mySide,
  labels,
}: {
  messages: LogMessage[];
  mySide: "a" | "b" | null;
  labels: { a: string; b: string };
}) {
  if (messages.length === 0) {
    return <p className="text-sm text-muted">会話の記録はありません。</p>;
  }
  const rightSide = mySide ?? "b";
  return (
    <ol className="space-y-3" aria-label="エージェント同士の会話">
      {messages.map((m) => {
        const right = m.speaker === rightSide;
        return (
          <li key={m.turn} className={`flex ${right ? "justify-end" : "justify-start"}`}>
            <div className={`max-w-[85%] space-y-1 ${right ? "text-right" : "text-left"}`}>
              <p className="text-xs text-muted">{labels[m.speaker]}</p>
              <p
                className={`whitespace-pre-line rounded-2xl px-4 py-2 text-left text-sm leading-relaxed ${
                  right ? "bg-brand-soft" : "border border-line bg-surface"
                }`}
              >
                {m.content}
              </p>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

/** jsonb の理由の配列を文字列の配列にする */
export function toReasons(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
}
