import {
  DOCUMENT_TYPES,
  documentTypeLabel,
  type DocumentType,
  type ProfileStatus,
} from "./constants/labels";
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
 * 出し直しの回数を運営が戻せる利用者の状態（設計判断 80・177）。年齢確認を出せる状態と同じ
 * （申請の RLS の age_verifications_insert_own_pending）。利用停止・退会・待機中の人は戻さない
 */
export const AGE_RETRY_RESETTABLE_STATUSES: readonly ProfileStatus[] = [
  "onboarding",
  "active",
  "paused",
];

/**
 * 年齢確認の画面の文言（Web とアプリで共通）。
 * 登録では、あなたのAIができてから年齢確認に進む（設計判断 135）ので、そのときは最後の手続きだと伝える
 */
export const AGE_STEP_TEXT = {
  lead: "法律により、18歳以上であることの確認が必要です。年齢と生年月日がわかる書類の画像と、ご本人の確認のための自撮り（顔認証）を提出してください。運営が目視で確認します。",
  /** あなたのAIができてから年齢確認に来た人に、先頭に足す */
  readyPrefix: "あなたのAIができあがりました。登録は、これが最後の手続きです。",
  pendingTitle: "年齢確認の審査中です",
  /** 審査を待つ間に、まだ質問票とあなたのAIが残っている人（先に年齢確認を出した人） */
  pendingWithStepsLeft:
    "審査が終わるとメールでお知らせします。審査を待つ間に、質問票とあなたのAIの準備を進められます。",
  pendingReady:
    "審査が終わるとメールでお知らせします。あなたのAIの準備はできています。承認されたら、ホームから始められます。",
} as const;

/**
 * 書類の画像の欄の案内（Web とアプリで共通。設計判断 167）。
 * 法律が求めるのは、生年月日・書類の名称・発行者の名称が書かれた部分だけなので、裏面（住所の変更や臓器提供の
 * 意思表示）は受け取らない。裏表の2枚が要ると思って迷わないよう、要らない所も書く。
 * 書類を選ぶ前は、パスポートの撮る所も添える
 */
export function documentImageHelp(type: DocumentType | null): string {
  const doc = DOCUMENT_TYPES.find((d) => d.value === type);
  const side = doc?.side ?? "表面（パスポートは顔写真のページ）";
  const skip = doc?.skip ?? "裏面";
  return `生年月日、書類の名前、発行したところ（公安委員会など）が読み取れるように、${side}の全体を撮影してください。${skip}は要りません。画像は審査が終わりしだい削除します。`;
}

const FOREIGN_PASSPORT = "パスポートは、日本以外の国のものも使えます。";
const MY_NA_LICENSE = `マイナ免許証（運転免許の情報を入れたマイナンバーカード）だけをお持ちの方は、「${documentTypeLabel("my_number_card")}」を選んでください。`;

/**
 * 書類の種類の案内（Web とアプリで共通。設計判断 167・184）。
 * - パスポートは、発行した国を問わない。施行規則の書き方は「旅券その他の年齢又は生年月日を証する書面」で、
 *   日本の旅券に限っていない（届出のときに窓口でも確かめる。docs/filings.md）
 * - マイナ免許証は、カードの表面に免許の情報が書かれないので、マイナンバーカードとして出してもらう
 */
export const ID_DOCUMENT_TEXT = {
  foreignPassport: FOREIGN_PASSPORT,
  myNaLicense: MY_NA_LICENSE,
  /** 書類の種類の欄に出す案内（上の2つ） */
  help: `${FOREIGN_PASSPORT}${MY_NA_LICENSE}`,
} as const;

/**
 * 18歳未満と分かったときの却下の理由（運営の審査で選ぶ。設計判断 135）。
 * 選ぶと、質問票・あなたのAI・写真などの登録の内容を消し、ログインできなくする（退会と同じ消し方）
 */
export const AGE_REJECT_REASON_MINOR = "18歳未満のため、ご利用いただけません";

/**
 * 同じ人がすでに登録していると分かったときの却下の理由（運営の審査で選ぶ。設計判断 188）。
 * 氏名と生年月日の符号が同じアカウントを、運営が同じ人と確かめたときに選ぶ。選ぶと、却下の回数の上限
 * （設計判断 80）を待たずに、画面から出し直せなくする（運営は「出し直せるように戻す」で戻せる）
 */
export const AGE_REJECT_REASON_DUPLICATE = "すでに登録されています";

/** 利用停止の人と同じ人と分かったときの却下の理由（設計判断 188）。選ぶと、画面から出し直せなくする */
export const AGE_REJECT_REASON_UNAVAILABLE = "ご利用いただけません";

/** 入れた氏名が書類と違うときの却下の理由（出し直せる。設計判断 188） */
export const AGE_REJECT_REASON_NAME_MISMATCH = "お名前が書類と一致しない";

/** 画面から出し直せなくする却下の理由か（同じ人の登録として却下した。設計判断 188） */
export function isBlockingAgeRejection(reason: string | null | undefined): boolean {
  const value = reason?.trim();
  return value === AGE_REJECT_REASON_DUPLICATE || value === AGE_REJECT_REASON_UNAVAILABLE;
}

/** 同じ人がすでに登録していたときの文言（Web とアプリで共通。設計判断 188） */
export const AGE_DUPLICATE_TEXT = {
  title: "すでに登録されています",
  body: "提出いただいた書類のお名前と生年月日で、すでにご登録があります。Sakini は、お一人につき1つのアカウントでご利用いただけます。前のアカウントでログインしてください。お心当たりがない場合や、前のアカウントにログインできない場合は、お問い合わせフォーム（種類：登録・ログイン・退会）からご連絡ください。",
} as const;

/** 利用停止の人と同じ人だったときの文言（Web とアプリで共通。理由の中身は書かない。設計判断 188） */
export const AGE_UNAVAILABLE_TEXT = {
  title: "ご利用いただけません",
  body: "提出いただいた書類では、Sakini をご利用いただけません。ご不明な点は、お問い合わせフォーム（種類：登録・ログイン・退会）からご連絡ください。",
} as const;

/**
 * 画面から出し直せないときの文言（Web とアプリで共通）。最後の却下の理由で分ける：同じ人がすでに登録している・
 * 利用停止の人と同じ人（設計判断 188）、それ以外は却下の回数の上限（設計判断 80）
 */
export function ageRetryBlockedText(lastRejectReason: string | null | undefined): {
  readonly title: string;
  readonly body: string;
} {
  const reason = lastRejectReason?.trim();
  if (reason === AGE_REJECT_REASON_DUPLICATE) return AGE_DUPLICATE_TEXT;
  if (reason === AGE_REJECT_REASON_UNAVAILABLE) return AGE_UNAVAILABLE_TEXT;
  return AGE_RETRY_BLOCKED_TEXT;
}

/** 書類のとおりの姓・名の長さの上限（DB の age_verifications と同じ。設計判断 188） */
export const PERSON_NAME_MAX_LENGTH = 50;

/**
 * 年齢確認の氏名の欄の案内（Web とアプリで共通。設計判断 188）。
 * 運営が書類と照らし合わせ、同じ人の二重登録を見つけるために使う。氏名は審査が済んだら消す
 */
export const PERSON_NAME_TEXT = {
  familyLabel: "姓",
  givenLabel: "名",
  help: "書類に書かれているとおりに入れてください（パスポートはローマ字のとおり）。運営が書類と照らし合わせます。お名前は審査が終わりしだい削除し、同じ方の二重登録を見つけるための、元に戻せない符号だけを残します。",
  givenHelp: "書類に名がない方は、空欄のままにしてください。",
} as const;

/**
 * 本人確認のやり直しを頼まれたときの文言（Web とアプリで共通。設計判断 83）。
 * なりすましや18歳未満の疑いの通報を運営が確かめ、確かめきれないときに頼む（設計判断 177）。
 * どちらで頼んだかは本人に言わない。済むまで AIマッチングとメッセージはお休み
 */
export const REVERIFICATION_TEXT = {
  title: "本人確認のやり直しをお願いしています",
  body: "ご本人であることと年齢をあらためて確かめるため、年齢と生年月日がわかる書類と、自撮り（顔認証）をもう一度提出してください。運営が確かめ終わるまで、AIマッチングとメッセージはお休みになります。",
  pendingTitle: "本人確認のやり直しを審査中です",
  pendingBody:
    "運営が確かめ終わると、メールでお知らせします。それまで、AIマッチングとメッセージはお休みになります。",
} as const;
