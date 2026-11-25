import { MINIMUM_AGE } from "./constants/legal";

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

/** "YYYY-MM-DD" を年・月・日に分ける。実在しない日付は null */
export function parseIsoDate(value: string): { year: number; month: number; day: number } | null {
  const match = DATE_PATTERN.exec(value);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return { year, month, day };
}

/** 日本時間（UTC+9）の今日を "YYYY-MM-DD" で返す */
export function todayInJapan(now: Date = new Date()): string {
  const jst = new Date(now.getTime() + 9 * 60 * 60 * 1000);
  return jst.toISOString().slice(0, 10);
}

/**
 * 満年齢を返す。誕生日当日に1つ増える（DB 側の判定 birth_date <= today - 18 years と同じ）。
 * 2月29日生まれは、うるう年でない年は3月1日に1つ増える。
 */
export function calculateAge(birthDate: string, today: string = todayInJapan()): number {
  const birth = parseIsoDate(birthDate);
  const now = parseIsoDate(today);
  if (!birth || !now) {
    throw new Error(`invalid date: ${birthDate} / ${today}`);
  }
  let age = now.year - birth.year;
  if (now.month < birth.month || (now.month === birth.month && now.day < birth.day)) {
    age -= 1;
  }
  return age;
}

/** 利用できる年齢（18歳以上）かどうか */
export function isAdult(birthDate: string, today: string = todayInJapan()): boolean {
  return calculateAge(birthDate, today) >= MINIMUM_AGE;
}

/**
 * 年齢確認の出し直しの上限に達したときの文言（Web とアプリで共通。設計判断 80）。
 * 上限の回数は DB の service_settings（age_verification_max_rejections。既定3回）
 */
export const AGE_RETRY_BLOCKED_TEXT = {
  title: "年齢確認の出し直しの回数が上限に達しました",
  body: "提出いただいた書類・自撮りでは、続けて確認できませんでした。お手数ですが、お問い合わせフォーム（種類：登録・ログイン・退会）からご連絡ください。運営が確かめて、ご案内します。",
} as const;

/**
 * 本人確認のやり直しを頼まれたときの文言（Web とアプリで共通。設計判断 83）。
 * なりすましなどの通報を運営が確かめ、疑わしいときに頼む。済むまで AIマッチングとメッセージはお休み
 */
export const REVERIFICATION_TEXT = {
  title: "本人確認のやり直しをお願いしています",
  body: "プロフィールの写真がご本人のものかを確かめるため、年齢と生年月日がわかる書類と、自撮り（顔認証）をもう一度提出してください。運営が確かめ終わるまで、AIマッチングとメッセージはお休みになります。",
  pendingTitle: "本人確認のやり直しを審査中です",
  pendingBody:
    "運営が確かめ終わると、メールでお知らせします。それまで、AIマッチングとメッセージはお休みになります。",
} as const;
