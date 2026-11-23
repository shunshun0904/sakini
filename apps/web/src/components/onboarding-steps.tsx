const STEPS = [
  { key: "consent", label: "同意" },
  { key: "area", label: "居住地" },
  { key: "age", label: "年齢確認" },
  { key: "profile", label: "質問票" },
  { key: "agent", label: "エージェント" },
] as const;

export type OnboardingStepKey = (typeof STEPS)[number]["key"];

/** 登録手続きの進み具合 */
export function OnboardingSteps({ current }: { current: OnboardingStepKey }) {
  const currentIndex = STEPS.findIndex((s) => s.key === current);
  return (
    <nav aria-label="登録の手順" className="mb-6">
      <ol className="flex items-center gap-1">
        {STEPS.map((step, index) => {
          const state = index < currentIndex ? "done" : index === currentIndex ? "current" : "todo";
          return (
            <li key={step.key} className="flex flex-1 flex-col items-center gap-1">
              <span
                aria-hidden
                className={`h-1.5 w-full rounded-full ${
                  state === "todo" ? "bg-line" : "bg-brand"
                }`}
              />
              <span
                aria-current={state === "current" ? "step" : undefined}
                className={`text-[11px] ${state === "current" ? "font-bold text-brand-strong" : "text-muted"}`}
              >
                {step.label}
              </span>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
