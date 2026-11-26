import {
  AFTER_MATCH_RATING_LABELS,
  FEEDBACK_CATEGORIES,
  WITHDRAWAL_CHOICES,
  WITHDRAWAL_REASONS,
  type Database,
  type WithdrawalChoice,
} from "@sakini/shared";

/** 運営の画面「利用者の声」（設計判断 94）の集計。feedback の行から、入口ごとにまとめる */
export type FeedbackRow = Pick<
  Database["public"]["Tables"]["feedback"]["Row"],
  "id" | "source" | "category" | "reasons" | "rating" | "body" | "created_at"
>;

export type FeedbackItem = { id: string; createdAt: string; label: string; body: string };

export type FeedbackSummary = {
  withdrawal: {
    total: number;
    /** 理由ごとの件数（多い順。選ばれなかった理由は出さない） */
    reasons: { label: string; count: number }[];
    comments: FeedbackItem[];
  };
  afterMatch: {
    answered: number;
    skipped: number;
    /** 5（とても役立った）から1の順 */
    distribution: { rating: number; label: string; count: number }[];
    /** 答えた人の平均（1〜5）。まだなければ null */
    average: number | null;
    comments: FeedbackItem[];
  };
  /** ホームから送ったご意見と、問い合わせのご意見（新しい順） */
  opinions: FeedbackItem[];
};

const REASON_LABELS = new Map<string, string>(WITHDRAWAL_REASONS.map((r) => [r.value, r.label]));
const CATEGORY_LABELS = new Map<string, string>(FEEDBACK_CATEGORIES.map((c) => [c.value, c.label]));

/** 本文の一覧に出す件数（入口ごと） */
export const FEEDBACK_LIST_LIMIT = 50;

/** 集計の始まり（days 日前の日時。ISO 形式） */
export function sinceDaysAgo(days: number, now: Date = new Date()): string {
  return new Date(now.getTime() - days * 86_400_000).toISOString();
}

function newestFirst(a: FeedbackRow, b: FeedbackRow): number {
  return b.created_at.localeCompare(a.created_at);
}

export function summarizeFeedback(rows: readonly FeedbackRow[]): FeedbackSummary {
  const sorted = [...rows].sort(newestFirst);
  const withdrawal = sorted.filter((r) => r.source === "withdrawal");
  const afterMatch = sorted.filter((r) => r.source === "after_match");

  const reasonCounts = new Map<string, number>();
  for (const row of withdrawal) {
    for (const reason of new Set(row.reasons)) {
      reasonCounts.set(reason, (reasonCounts.get(reason) ?? 0) + 1);
    }
  }

  const rated = afterMatch.filter((r) => r.rating !== null);
  const sum = rated.reduce((total, r) => total + (r.rating ?? 0), 0);

  const item = (row: FeedbackRow, label: string): FeedbackItem => ({
    id: row.id,
    createdAt: row.created_at,
    label,
    body: row.body ?? "",
  });

  return {
    withdrawal: {
      total: withdrawal.length,
      reasons: [...reasonCounts]
        .map(([value, count]) => ({ label: REASON_LABELS.get(value) ?? value, count }))
        .sort((a, b) => b.count - a.count),
      comments: withdrawal
        .filter((r) => r.body)
        .slice(0, FEEDBACK_LIST_LIMIT)
        .map((r) => item(r, r.reasons.map((v) => REASON_LABELS.get(v) ?? v).join("・"))),
    },
    afterMatch: {
      answered: rated.length,
      skipped: afterMatch.length - rated.length,
      distribution: ([5, 4, 3, 2, 1] as const).map((rating) => ({
        rating,
        label: AFTER_MATCH_RATING_LABELS[rating],
        count: rated.filter((r) => r.rating === rating).length,
      })),
      average: rated.length > 0 ? sum / rated.length : null,
      comments: rated
        .filter((r) => r.body)
        .slice(0, FEEDBACK_LIST_LIMIT)
        .map((r) =>
          item(r, AFTER_MATCH_RATING_LABELS[r.rating as keyof typeof AFTER_MATCH_RATING_LABELS]),
        ),
    },
    opinions: sorted
      .filter((r) => r.source === "home" || r.source === "contact")
      .slice(0, FEEDBACK_LIST_LIMIT)
      .map((r) =>
        item(
          r,
          r.source === "contact"
            ? "お問い合わせ"
            : `ホーム・${CATEGORY_LABELS.get(r.category ?? "") ?? "その他"}`,
        ),
      ),
  };
}

/** 退会の手前の画面で選ばれたもの（設計判断 125）。運営の画面での呼び方（「退会する」は確認へ進んだ数で、退会した数ではない） */
export const WITHDRAWAL_CHOICE_ADMIN_LABELS: Record<WithdrawalChoice, string> = {
  pause: "お相手探しをお休みにした",
  end_membership: "有料会員だけやめる（解約の画面へ進んだ）",
  withdraw: "退会する（退会の確認へ進んだ）",
};

/** 退会の手前の画面で選ばれた数（選択肢の順。選ばれていないものも0件で出す） */
export function summarizeWithdrawalChoices(
  rows: readonly { choice: string }[],
): { choice: WithdrawalChoice; label: string; count: number }[] {
  return WITHDRAWAL_CHOICES.map((choice) => ({
    choice,
    label: WITHDRAWAL_CHOICE_ADMIN_LABELS[choice],
    count: rows.filter((r) => r.choice === choice).length,
  }));
}
