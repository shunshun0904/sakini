import type { ReactNode } from "react";
import { TALK_TEXT, groupMessagesByDay } from "@sakini/shared";

type LogMessage = {
  turn: number;
  speaker: "a" | "b";
  content: string;
  day?: number | null;
  /** 発言の下に小さく出す一言（運営の画面で、まだ見せていない・見せない発言の印に使う） */
  note?: string | null;
};

/**
 * AIどうしの会話ログ。mySide の発言を右側に出す（運営の画面では null で左右を a / b に固定）。
 * collapseAfter を渡すと、最初の何件かだけを見せ、残りは「続きを読む」で開く。
 * byDay を付けると、数晩の会話を「1日目」「2日目」…の見出しで区切る（畳まない。設計判断 197）。
 * more を渡すと、最後の発言の下に出す（会話の途中の「次は20時ごろに届きます。」など）。
 * animated を付けると、発言が順に浮かび上がる（お相手のプロフィール。設計判断 116）。
 * myAction を渡すと、mySide の発言の下に出す（「私らしくない」。本人の画面だけ。設計判断 251）。
 * myAvatar を渡すと、mySide の発言の名前の横に出す（あなたのAIのアバター。本人の画面だけ。設計判断 201）
 */
export function ConversationLog({
  messages,
  mySide,
  labels,
  collapseAfter,
  animated = false,
  byDay = false,
  more,
  myAvatar,
  myAction,
}: {
  messages: LogMessage[];
  mySide: "a" | "b" | null;
  labels: { a: string; b: string };
  collapseAfter?: number;
  animated?: boolean;
  byDay?: boolean;
  more?: string;
  myAvatar?: ReactNode;
  myAction?: (message: { turn: number; content: string }) => ReactNode;
}) {
  if (messages.length === 0) {
    return <p className="text-sm text-muted">会話の記録はありません。</p>;
  }
  const rightSide = mySide ?? "b";
  // 浮かび上がる順（発言の順）
  const order = new Map([...messages].sort((x, y) => x.turn - y.turn).map((m, i) => [m.turn, i]));

  const item = (m: LogMessage) => {
    const right = m.speaker === rightSide;
    const index = order.get(m.turn) ?? 0;
    return (
      <li
        key={m.turn}
        className={`space-y-1 ${animated ? "animate-rise" : ""}`}
        style={animated ? { animationDelay: `${200 + Math.min(index, 6) * 110}ms` } : undefined}
      >
        <div
          className={`w-fit max-w-[85%] space-y-1 ${right ? "ml-auto text-right" : "text-left"}`}
        >
          {myAvatar && m.speaker === mySide ? (
            <p className="flex items-center justify-end gap-1 text-xs text-muted">
              {myAvatar}
              {labels[m.speaker]}
            </p>
          ) : (
            <p className="text-xs text-muted">{labels[m.speaker]}</p>
          )}
          <p
            className={`whitespace-pre-line rounded-2xl px-4 py-2 text-left text-sm leading-relaxed ${
              right ? "rounded-br-md bg-brand-soft" : "rounded-bl-md border border-line bg-surface"
            }`}
          >
            {m.content}
          </p>
          {m.note ? <p className="text-[11px] font-bold text-warn">{m.note}</p> : null}
        </div>
        {/* 開いた欄が細くならないよう、吹き出しの幅の外に置く */}
        {myAction && m.speaker === mySide ? <div className="text-right">{myAction(m)}</div> : null}
      </li>
    );
  };
  const moreNote = more ? <p className="text-center text-xs text-muted">{more}</p> : null;

  if (byDay) {
    return (
      <div className="space-y-5">
        {groupMessagesByDay(messages).map((group) => (
          <section key={group.day} className="space-y-3">
            <h3 className="flex items-center gap-3 text-xs font-bold text-muted">
              <span aria-hidden="true" className="h-px flex-1 bg-line" />
              {TALK_TEXT.dayLabel(group.day)}
              <span aria-hidden="true" className="h-px flex-1 bg-line" />
            </h3>
            <ol
              className="space-y-3"
              aria-label={`AIどうしの会話（${TALK_TEXT.dayLabel(group.day)}）`}
            >
              {group.messages.map(item)}
            </ol>
          </section>
        ))}
        {moreNote}
      </div>
    );
  }

  // 残りが少ないときは畳まない（1〜2件のために開かせない）
  const visibleCount =
    collapseAfter !== undefined && messages.length > collapseAfter + 2
      ? collapseAfter
      : messages.length;
  const visible = messages.slice(0, visibleCount);
  const rest = messages.slice(visibleCount);

  return (
    <div className="space-y-3">
      <ol className="space-y-3" aria-label="AIどうしの会話">
        {visible.map(item)}
      </ol>
      {rest.length > 0 ? (
        <details className="group">
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-center rounded-full border border-line text-sm font-bold text-brand-strong [&::-webkit-details-marker]:hidden">
            <span className="group-open:hidden">続きを読む（残り{rest.length}件）</span>
            <span className="hidden group-open:inline">会話の続きを閉じる</span>
          </summary>
          <ol className="space-y-3 pt-3" aria-label="AIどうしの会話の続き">
            {rest.map(item)}
          </ol>
        </details>
      ) : null}
      {moreNote}
    </div>
  );
}

export { toReasons } from "@/lib/interests";
