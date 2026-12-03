import { aiUnderstanding, questionnaireThanks, type Answers } from "@sakini/shared";
import { AiOrb } from "@/components/ai-orb";

/**
 * 質問票を答え終えたときのお礼（写真の画面の上の帯。オーナーの判断 2026-12-03。設計判断 161）。
 * 答えてくれたことを労い、理解度と、残りの手続き（写真→あなたのAIを作る）への励ましを添える
 */
export function QuestionnaireThanks({ answers }: { answers: Answers }) {
  const { title, lines } = questionnaireThanks(aiUnderstanding(answers));
  return (
    <section
      role="status"
      aria-label="質問票のお礼"
      className="glass flex items-start gap-3 rounded-2xl p-4"
    >
      <AiOrb size={44} />
      <div className="min-w-0 flex-1 space-y-1">
        <p className="font-bold text-brand-strong">{title}</p>
        {lines.map((line) => (
          <p key={line} className="text-sm">
            {line}
          </p>
        ))}
      </div>
    </section>
  );
}
