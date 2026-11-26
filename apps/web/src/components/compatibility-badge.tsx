import type { CSSProperties } from "react";
import { COMPATIBILITY_TEXT } from "@sakini/shared";

/**
 * 相性の目安（％。設計判断 90）の札。小さな輪が、開いたときに目安の分だけ満ちていく（設計判断 116）。
 * 輪は飾りなので読み上げない（文字で同じことを書いている）
 */
export function CompatibilityBadge({
  percent,
  className = "",
}: {
  percent: number;
  className?: string;
}) {
  return (
    <span
      title={COMPATIBILITY_TEXT.note}
      className={`inline-flex items-center gap-1.5 rounded-full bg-[linear-gradient(110deg,var(--color-brand),var(--color-brand-2))] px-3 py-1 text-xs font-extrabold text-white shadow-[0_6px_18px_-8px_color-mix(in_srgb,var(--color-glow-1)_90%,transparent)] ${className}`}
    >
      <span
        aria-hidden="true"
        className="pct-ring size-3.5 shrink-0"
        style={{ "--pct": percent } as CSSProperties}
      />
      {COMPATIBILITY_TEXT.label(percent)}
    </span>
  );
}
