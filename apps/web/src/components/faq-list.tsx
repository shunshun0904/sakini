import { Phrases } from "@/components/phrases";

export type Faq = { q: string; a: string };

/** よくある質問（押すと答えが開く。JavaScript は使わない）。トップと料金プランで使う */
export function FaqList({ items }: { items: readonly Faq[] }) {
  return (
    <ul className="divide-y divide-line overflow-hidden rounded-[var(--radius-card)] border border-line bg-surface">
      {items.map((item) => (
        <li key={item.q}>
          <details className="group px-4 py-3">
            <summary className="flex cursor-pointer list-none items-start justify-between gap-3 font-bold [&::-webkit-details-marker]:hidden">
              <span>
                <span className="mr-1 text-brand dark:text-brand-strong">Q.</span>
                <Phrases text={item.q} />
              </span>
              <span
                aria-hidden="true"
                className="mt-0.5 shrink-0 text-muted transition-transform group-open:rotate-45"
              >
                ＋
              </span>
            </summary>
            <p className="mt-2 text-sm">
              <span className="mr-1 font-bold text-brand dark:text-brand-strong">A.</span>
              {item.a}
            </p>
          </details>
        </li>
      ))}
    </ul>
  );
}
