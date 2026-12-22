import { parseIsoDate } from "./age";
import { TERMS_VERSION } from "./constants/legal";

/**
 * 利用規約・プライバシーポリシーの改定の、事前のお知らせ（設計判断 255。オーナーの判断 2026-12-22）。
 * 次の改定から、効力が生じる日より前に、画面のお知らせとメールの両方で知らせてから版を上げる。手順は docs/deployment.md
 */
export interface TermsRevision {
  /** 効力が生じる日（YYYY-MM-DD）。この日に TERMS_VERSION をこの値に上げる */
  effectiveOn: string;
  /** 変わるところ。規約とポリシーのページの上と、お知らせに出す（どの条をどう変えるかが分かるように書く） */
  changes: readonly string[];
}

/** 事前に知らせてから版を上げた改定の記録 */
export interface AnnouncedTermsRevision {
  effectiveOn: string;
  /** メールで知らせた日（YYYY-MM-DD。運営の「お知らせ」に残る） */
  emailedOn: string;
}

/** メールで知らせてから効力が生じるまで、少なくとも空ける日数 */
export const TERMS_REVISION_NOTICE_DAYS = 7;

/** 事前にメールで知らせる決まりの前の、最後の版。これより後の版は、事前のお知らせがないとテストで止まる */
export const LAST_TERMS_VERSION_WITHOUT_NOTICE = "2026-12-22";

/** これからの改定（予定がなければ null）。入れて出すと、規約とポリシーのページの上に「改定の予定」が出る */
export const UPCOMING_TERMS_REVISION: TermsRevision | null = null;

/** 事前に知らせた改定。版を上げるときに、メールで知らせた日を足す */
export const ANNOUNCED_TERMS_REVISIONS: readonly AnnouncedTermsRevision[] = [];

/** 「2027年2月1日」の形 */
export function formatTermsDate(date: string): string {
  const parsed = parseIsoDate(date);
  return parsed ? `${parsed.year}年${parsed.month}月${parsed.day}日` : date;
}

/** 運営の「お知らせ」に入れる、改定の事前のお知らせの見出しと本文（画面の上部とメールの両方に使う） */
export function termsRevisionNotice(
  revision: TermsRevision,
  termsUrl: string,
): { title: string; body: string } {
  return {
    title: "利用規約・プライバシーポリシーの改定のお知らせ",
    body: [
      `${formatTermsDate(revision.effectiveOn)}に、利用規約・プライバシーポリシーを改定します。`,
      "",
      "変わるところ",
      ...revision.changes.map((change) => `・${change}`),
      "",
      `いまの規約と改定の予定：${termsUrl}`,
      "",
      "改定の日以降に Sakini を開くと、同意の画面が出ます。改定に同意されない場合は、設定から退会できます。",
    ].join("\n"),
  };
}

function daysBetween(from: string, to: string): number {
  return (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000;
}

/**
 * 規約の版とお知らせの決まりに合わないところ（なければ空）。テストで確かめ、
 * 事前に知らせずに版を上げる変更を CI で止める。
 */
export function termsRevisionProblems({
  version = TERMS_VERSION,
  upcoming = UPCOMING_TERMS_REVISION,
  announced = ANNOUNCED_TERMS_REVISIONS,
}: {
  version?: string;
  upcoming?: TermsRevision | null;
  announced?: readonly AnnouncedTermsRevision[];
} = {}): string[] {
  const problems: string[] = [];
  if (version > LAST_TERMS_VERSION_WITHOUT_NOTICE) {
    const record = announced.find((r) => r.effectiveOn === version);
    if (!record) {
      problems.push(`${version} の改定を、事前にメールで知らせた記録がありません`);
    } else if (!parseIsoDate(record.emailedOn)) {
      problems.push(`${version} の改定を知らせた日が、YYYY-MM-DD の日付ではありません`);
    } else if (daysBetween(record.emailedOn, version) < TERMS_REVISION_NOTICE_DAYS) {
      problems.push(
        `${version} の改定を知らせたのが、効力が生じる日の${TERMS_REVISION_NOTICE_DAYS}日前より後です`,
      );
    }
  }
  if (upcoming) {
    if (!parseIsoDate(upcoming.effectiveOn)) {
      problems.push("改定の予定の日が、YYYY-MM-DD の日付ではありません");
    } else if (upcoming.effectiveOn <= version) {
      problems.push("改定の予定が、いまの版より後の日になっていません（済んだ予定は null に戻す）");
    }
    if (upcoming.changes.length === 0 || upcoming.changes.some((c) => !c.trim())) {
      problems.push("改定の予定に、変わるところが書かれていません");
    }
  }
  return problems;
}
