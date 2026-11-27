"use client";

import { useState, type ChangeEvent } from "react";
import { formatYen } from "@sakini/shared";
import { Alert } from "@/components/ui/alert";
import { Card } from "@/components/ui/card";
import { refundEstimate, type RefundInput } from "@/lib/admin-refunds";

const FIELD = "w-full rounded-xl border border-line bg-surface px-3 py-2 text-sm";

/** 日付の表示（例：2026年1月31日）。計算は日付どおりにするため UTC で持っている */
function dayLabel(date: Date): string {
  return `${date.getUTCFullYear()}年${date.getUTCMonth() + 1}月${date.getUTCDate()}日`;
}

/**
 * 返金の計算の入力と結果。入れた値はこの画面の中だけで計算し、どこにも送らない
 * （URL にも出さない。フォームの送り方の決まり。設計判断 115）
 */
export function RefundCalculator() {
  const [input, setInput] = useState<RefundInput>({
    months: "12",
    paid: "",
    renews: "",
    withdrawn: "",
  });
  const filled = Boolean(input.paid && input.renews && input.withdrawn);
  const result = filled ? refundEstimate(input) : null;

  const update =
    (key: keyof RefundInput) => (event: ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
      const { value } = event.target;
      setInput((current) => ({ ...current, [key]: value }));
    };

  return (
    <>
      <Card className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="space-y-1 text-sm font-bold">
            <span>プラン</span>
            <select value={input.months} onChange={update("months")} className={FIELD}>
              <option value="3">3か月プラン</option>
              <option value="6">6か月プラン</option>
              <option value="12">12か月プラン</option>
            </select>
          </label>
          <label className="space-y-1 text-sm font-bold">
            <span>払った額（円・税込み）</span>
            <input
              type="number"
              inputMode="numeric"
              min={0}
              step={1}
              value={input.paid}
              onChange={update("paid")}
              className={FIELD}
            />
          </label>
          <label className="space-y-1 text-sm font-bold">
            <span>次の更新日（今の期間の終わり）</span>
            <input type="date" value={input.renews} onChange={update("renews")} className={FIELD} />
          </label>
          <label className="space-y-1 text-sm font-bold">
            <span>退会した日</span>
            <input
              type="date"
              value={input.withdrawn}
              onChange={update("withdrawn")}
              className={FIELD}
            />
          </label>
        </div>
        {filled ? null : (
          <p className="text-xs text-muted">
            払った額・次の更新日・退会した日を入れると、返金額を出します。
          </p>
        )}
      </Card>

      <div aria-live="polite" className="space-y-3">
        {result?.kind === "error" ? <Alert tone="warn">{result.message}</Alert> : null}
        {result?.kind === "ok" ? (
          <section aria-labelledby="refund-result" className="space-y-3">
            <h2 id="refund-result" className="text-lg font-bold">
              返金額：{formatYen(result.refundYen)}
            </h2>
            <dl className="divide-y divide-line rounded-2xl border border-line bg-surface text-sm">
              {(
                [
                  ["今の期間の始め", dayLabel(result.periodStart)],
                  ["使った月数", `${result.usedMonths}か月（1か月に満たない日は1か月）`],
                  ["払った額", formatYen(result.paidYen)],
                  [
                    "使った分",
                    `− ${formatYen(result.usedYen)}（2,980円 × ${result.usedMonths}か月）`,
                  ],
                  ["事務手数料", `− ${formatYen(result.feeYen)}`],
                  ["返金額", formatYen(result.refundYen)],
                ] as const
              ).map(([label, value]) => (
                <div key={label} className="grid grid-cols-[8rem_1fr] gap-3 px-4 py-3">
                  <dt className="font-bold">{label}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
          </section>
        ) : null}
      </div>
    </>
  );
}
