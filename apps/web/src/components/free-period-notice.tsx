import { freePeriodLabel, type ServicePhase } from "@sakini/shared";

/**
 * 事前登録・β版の期間中は全員がすべて無料であることを伝える帯（正式公開の後は出さない）。
 * 料金プラン・トップ・マイページで同じ見た目にする。
 */
export function FreePeriodNotice({ phase }: { phase: ServicePhase }) {
  const label = freePeriodLabel(phase);
  if (!label) return null;
  return (
    <div
      role="note"
      aria-label={label}
      className="flex items-start gap-3 rounded-[var(--radius-card)] border-2 border-brand bg-brand-soft p-4 text-left text-sm"
    >
      <span className="shrink-0 rounded-full bg-brand px-2.5 py-0.5 text-xs font-bold text-white">
        {phase === "prelaunch" ? "事前登録" : "β版"}
      </span>
      <p className="[word-break:auto-phrase]">
        <span className="block font-bold text-brand-strong">{label}</span>
        {phase === "prelaunch"
          ? "β版の公開から、AIマッチングが始まります。本マッチング後のメッセージも、どなたも無料です。"
          : "本マッチング後のメッセージも、どなたも無料でご利用いただけます。"}
      </p>
    </div>
  );
}
