import { phaseBadge, type ServicePhase } from "@sakini/shared";
import { PhaseNotice } from "@/components/phase-notice";

/**
 * 事前登録・β版であることを伝える印（設計判断 140）。トップ・ログイン・ホームに置く。正式公開の後は何も出さない。
 *   - 画面の右上の角に、斜めの帯（押す操作のじゃまをしない飾り。読み上げは、お知らせとトップの帯が受け持つ）
 *   - 最初に1回だけのお知らせ（components/phase-notice.tsx）
 * 狭い画面では、上部の右のリンク（ログイン・ホームへ）を帯の下から外す（globals.css の data-phase-ribbon）
 */
export function PhaseBadge({ phase }: { phase: ServicePhase }) {
  const badge = phaseBadge(phase);
  if (!badge) return null;
  return (
    <>
      <div
        data-phase-ribbon=""
        aria-hidden="true"
        className="pointer-events-none fixed right-0 top-0 z-30 size-21 overflow-hidden print:hidden"
        // 画面を切り替えても動かさない（上のヘッダーと同じ。globals.css）
        style={{ viewTransitionName: "phase-ribbon" }}
      >
        <span className="absolute left-0 top-[13px] block w-30 rotate-45 bg-[linear-gradient(110deg,var(--color-brand),var(--color-brand-2))] py-1 text-center text-[11px] font-bold leading-[14px] tracking-wider text-white shadow-[0_4px_12px_-4px_rgb(0_0_0/0.35)]">
          {badge.ribbon}
        </span>
      </div>
      <PhaseNotice phase={phase} />
    </>
  );
}
