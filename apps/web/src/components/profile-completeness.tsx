import Link from "next/link";
import type { CSSProperties } from "react";
import { COMPLETENESS_LEAD, PATHS, type Completeness, type CompletenessItem } from "@sakini/shared";
import { CheckIcon, ChevronRightIcon } from "@/components/icons";

/** 入力し直す画面（質問票の編集の、写真の画面か設問） */
function hrefFor(item: CompletenessItem): string {
  return `${PATHS.profile}?step=${item.target}`;
}

/** 写真は「追加する」、ほかは「入力する」 */
function actionLabel(item: CompletenessItem): string {
  return item.target === "photos" ? "追加する" : "入力する";
}

function itemLabel(item: CompletenessItem): string {
  return item.remaining ? `${item.label}（${item.remaining}）` : item.label;
}

/** 充実度のメーター。開いたときに左から満ちていく（設計判断 116） */
function Meter({ percent }: { percent: number }) {
  return (
    <div
      role="progressbar"
      aria-label="プロフィールの充実度"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent}
      className="h-2.5 overflow-hidden rounded-full bg-brand-soft"
    >
      <div
        className="h-full origin-left animate-grow-x rounded-full bg-[linear-gradient(90deg,var(--color-brand),var(--color-glow-1))] shadow-[0_0_12px_color-mix(in_srgb,var(--color-glow-1)_60%,transparent)] transition-[width]"
        style={{ width: `${Math.max(percent, 4)}%` }}
      />
    </div>
  );
}

function Header({ completeness }: { completeness: Completeness }) {
  return (
    <div className="space-y-2">
      <div className="flex items-baseline justify-between gap-3">
        <h2 id="completeness" className="font-bold">
          プロフィールの充実度
        </h2>
        <p className="shrink-0">
          {/* 見た目の数字は 0 から数え上がる。読み上げは、はじめから正しい数字 */}
          <span className="sr-only">{completeness.percent}</span>
          <span
            aria-hidden="true"
            className="count-up font-display text-3xl font-semibold text-brand tabular-nums dark:text-brand-strong"
            style={{ "--num": completeness.percent } as CSSProperties}
          />
          <span className="text-sm font-bold text-brand dark:text-brand-strong">%</span>
          <span className="ml-1.5 text-xs text-muted">
            {completeness.done}/{completeness.total}項目
          </span>
        </p>
      </div>
      <Meter percent={completeness.percent} />
    </div>
  );
}

/** ホーム：充実度と、次にやること（すべて済んだら出さない） */
export function ProfileCompletenessNudge({ completeness }: { completeness: Completeness }) {
  if (completeness.done >= completeness.total) return null;
  const next = completeness.next;
  return (
    <section
      aria-labelledby="completeness"
      className="glass space-y-3 rounded-[var(--radius-card)] p-5"
    >
      <Header completeness={completeness} />
      <p className="text-sm text-muted">{COMPLETENESS_LEAD}</p>
      {next ? (
        <Link
          href={hrefFor(next)}
          className="flex items-center gap-3 rounded-2xl bg-brand-soft px-4 py-3"
        >
          <span className="min-w-0 flex-1 [word-break:auto-phrase]">
            <span className="block text-xs font-bold text-brand-strong">次はこれ</span>
            <span className="block font-bold">{itemLabel(next)}</span>
            <span className="mt-0.5 block text-xs text-muted">{next.why}</span>
          </span>
          <ChevronRightIcon width={18} height={18} className="shrink-0 text-brand-strong" />
        </Link>
      ) : (
        <p className="rounded-2xl bg-brand-soft px-4 py-3 text-sm">
          写真を確認しています。確認が済むと、充実度が上がります。
        </p>
      )}
      <Link
        href={`${PATHS.mypage}#completeness`}
        className="inline-block text-sm font-bold text-brand-strong underline"
      >
        すべての項目を見る
      </Link>
    </section>
  );
}

/** マイページ：充実度と、すべての項目 */
export function ProfileCompletenessCard({ completeness }: { completeness: Completeness }) {
  const complete = completeness.done >= completeness.total;
  return (
    <section
      aria-labelledby="completeness"
      className="glass scroll-mt-20 space-y-4 rounded-[var(--radius-card)] p-5"
    >
      <Header completeness={completeness} />
      <p className="text-sm text-muted">
        {complete
          ? "プロフィールが充実しています。好みや近況が変わったら、ときどき見直してみてください。"
          : COMPLETENESS_LEAD}
      </p>
      <ul className="divide-y divide-line">
        {completeness.items.map((item) => (
          <li key={item.id} className="flex items-start gap-3 py-3">
            <span
              aria-hidden="true"
              className={`mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full ${
                item.done ? "bg-brand text-white" : "border-2 border-line"
              }`}
            >
              {item.done ? <CheckIcon width={14} height={14} strokeWidth={3} /> : null}
            </span>
            <div className="min-w-0 flex-1 [word-break:auto-phrase]">
              <p className="font-bold">
                {itemLabel(item)}
                <span className="sr-only">{item.done ? "（済み）" : "（まだ）"}</span>
              </p>
              {item.reviewing ? (
                <p className="text-xs font-bold text-brand-strong">写真を確認しています</p>
              ) : null}
              {item.done ? null : <p className="mt-0.5 text-xs text-muted">{item.why}</p>}
            </div>
            {item.done || item.reviewing ? null : (
              <Link
                href={hrefFor(item)}
                className="shrink-0 rounded-full border border-brand px-3 py-1 text-xs font-bold text-brand-strong"
                aria-label={`${item.label}を${actionLabel(item)}`}
              >
                {actionLabel(item)}
              </Link>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
