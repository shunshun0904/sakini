type LogMessage = { turn: number; speaker: "a" | "b"; content: string };

/**
 * エージェント同士の会話ログ。mySide の発言を右側に出す（運営の画面では null で左右を a / b に固定）。
 * collapseAfter を渡すと、最初の何件かだけを見せ、残りは「続きを読む」で開く。
 */
export function ConversationLog({
  messages,
  mySide,
  labels,
  collapseAfter,
}: {
  messages: LogMessage[];
  mySide: "a" | "b" | null;
  labels: { a: string; b: string };
  collapseAfter?: number;
}) {
  if (messages.length === 0) {
    return <p className="text-sm text-muted">会話の記録はありません。</p>;
  }
  const rightSide = mySide ?? "b";
  // 残りが少ないときは畳まない（1〜2件のために開かせない）
  const visibleCount =
    collapseAfter !== undefined && messages.length > collapseAfter + 2
      ? collapseAfter
      : messages.length;
  const visible = messages.slice(0, visibleCount);
  const rest = messages.slice(visibleCount);

  const item = (m: LogMessage) => {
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
  };

  return (
    <div className="space-y-3">
      <ol className="space-y-3" aria-label="エージェント同士の会話">
        {visible.map(item)}
      </ol>
      {rest.length > 0 ? (
        <details className="group">
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-center rounded-full border border-line text-sm font-bold text-brand-strong [&::-webkit-details-marker]:hidden">
            <span className="group-open:hidden">続きを読む（残り{rest.length}件）</span>
            <span className="hidden group-open:inline">会話の続きを閉じる</span>
          </summary>
          <ol className="space-y-3 pt-3" aria-label="エージェント同士の会話の続き">
            {rest.map(item)}
          </ol>
        </details>
      ) : null}
    </div>
  );
}

/** jsonb の理由の配列を文字列の配列にする */
export function toReasons(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
}
