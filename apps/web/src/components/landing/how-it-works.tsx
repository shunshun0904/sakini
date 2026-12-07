import { HOW_IT_WORKS_STEPS, type HowItWorksStepId } from "@sakini/shared";
import Image, { type StaticImageData } from "next/image";
import ageCheck from "@/assets/how-it-works/age-check.webp";
import aiTalk from "@/assets/how-it-works/ai-talk.webp";
import match from "@/assets/how-it-works/match.webp";
import questions from "@/assets/how-it-works/questions.webp";
import yourAi from "@/assets/how-it-works/your-ai.webp";

/**
 * 段ごとの絵（id と同じ名前の webp。アプリの assets/how-it-works にも同じ画像を置く。設計判断 221）。
 * 読み込むと、中身から名前の付いた /_next/static/media/ の URL になり、長く手元に置いてもらえる
 */
const IMAGES: Record<HowItWorksStepId, StaticImageData> = {
  questions,
  "your-ai": yourAi,
  "age-check": ageCheck,
  "ai-talk": aiTalk,
  match,
};

/**
 * トップの「マッチングまでの流れ」の5段（絵と短い文。文言は @sakini/shared の HOW_IT_WORKS_STEPS）。
 * 絵は前もって 1200×896 の webp にしてあるので、Next.js の画像の最適化は通さない（unoptimized）。
 * 最適化はできた画像をコンテナの .next/cache に書くが、画面のコンテナは根が読み取り専用（設計判断 149）。
 * 最初の画面より下にあるので、見えそうになってから読む（next/image の既定の loading="lazy"）
 */
export function HowItWorksSteps() {
  return (
    <ol>
      {HOW_IT_WORKS_STEPS.map((step, index) => (
        <li key={step.id} className="reveal">
          <div className="glass overflow-hidden rounded-[var(--radius-card)]">
            <Image
              src={IMAGES[step.id]}
              alt={step.alt}
              unoptimized
              className="block h-auto w-full dark:brightness-90"
            />
            <div className="p-5">
              <p className="text-xs font-bold tracking-wider text-brand dark:text-brand-strong">
                {step.label}
              </p>
              <h3 className="font-bold">{step.title}</h3>
              <p className="mt-1 text-sm text-muted">{step.body}</p>
            </div>
          </div>
          {index < HOW_IT_WORKS_STEPS.length - 1 ? (
            // 段どうしをつなぐ線（光が上から下へ流れる）
            <span aria-hidden="true" className="flow-line mx-auto block h-6 w-0.5 rounded-full" />
          ) : null}
        </li>
      ))}
    </ol>
  );
}
