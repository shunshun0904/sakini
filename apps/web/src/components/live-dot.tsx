/**
 * 「いま AI どうしが話している」を表す、脈打つ点（設計判断 197）。
 * 飾りなので読み上げない（すぐ隣に文字で書く）。動きを減らす設定では脈打たない
 */
export function LiveDot({ className = "" }: { className?: string }) {
  return (
    <span aria-hidden="true" className={`relative flex size-2.5 shrink-0 ${className}`}>
      <span className="absolute inline-flex size-full rounded-full bg-brand opacity-60 motion-safe:animate-ping" />
      <span className="relative inline-flex size-2.5 rounded-full bg-brand" />
    </span>
  );
}
