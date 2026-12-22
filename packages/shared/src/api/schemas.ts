import { z } from "zod";
import {
  ACQUAINTANCE_KINDS,
  ACQUAINTANCE_NAME_MAX_LENGTH,
  ACQUAINTANCE_TEXT,
  acquaintanceNameIsGeneric,
  acquaintanceNameTooShort,
} from "../acquaintance";
import { AI_CHAT_ERROR_TEXT, AI_CHAT_QUESTION_MAX } from "../ai-chat";
import { AI_REPORT_CATEGORY_VALUES, AI_REPORT_EXCERPT_MAX } from "../ai-report";
import { PERSON_NAME_MAX_LENGTH, isAdult } from "../age";
import { MEMBERSHIP_PLAN_MONTHS } from "../billing";
import { ATTRIBUTION_VALUE_PATTERN } from "../attribution";
import { DOCUMENT_TYPE_VALUES } from "../constants/labels";
import {
  DISCOVER_AGE_RANGE,
  DISCOVER_MAX_PAGE,
  DISCOVER_STATES,
  PICK_STATUSES,
  isPhotoPreview,
} from "../discover";
import { MEANINGLESS_ANSWER_TEXT, isMeaninglessText } from "../questionnaire/meaningless";
import { VOICE_REQUEST_MAX_LENGTH, VOICE_REQUEST_TEXT } from "../voice-request";
import { TERMS_VERSION } from "../constants/legal";
import { PREFECTURE_CODES, type PrefectureCode } from "../constants/prefectures";
import { LOCATION_CELL_RANGE, MAX_DISTANCE_OPTIONS } from "../location";
import { SERVICE_PHASES } from "../phase";
import { normalizeReferralCode } from "../referral";
import { REPORT_CATEGORY_VALUES, reportNeedsReason } from "../report";
import { WITHDRAWAL_CHOICES } from "../withdrawal";
import { WEB_PUSH_PREFIX, WEB_PUSH_TOKEN_MAX_LENGTH, parseWebPushToken } from "../web-push";

/**
 * 利用者向けAPI（設計書「API一覧」の Next.js 側）のリクエストとレスポンス。
 * サーバーは同じスキーマで検証し、Web と Expo は同じ型で呼ぶ。
 */

const prefectureCodeSchema = z
  .string()
  .refine((v): v is PrefectureCode => (PREFECTURE_CODES as readonly string[]).includes(v), {
    error: "都道府県を選んでください",
  });

// POST /api/consent ------------------------------------------------------------
const attributionValue = z.string().regex(ATTRIBUTION_VALUE_PATTERN, {
  error: "来た元の形が正しくありません",
});

/**
 * アプリが登録の同意のときに送る、Google Play の参照元（install referrer）から読んだ来た元（設計判断 129）。
 * Web は送らない（サーバーが Cookie から読む）
 */
export const signupAttributionSchema = z.object({
  source: attributionValue,
  medium: attributionValue.nullable().optional(),
  campaign: attributionValue.nullable().optional(),
  /** アプリを入れた時刻（30日を過ぎていれば数えない） */
  landedAt: z.iso.datetime({ offset: true }).optional(),
});
export type SignupAttribution = z.infer<typeof signupAttributionSchema>;

const TERMS_UPDATED_ERROR = "規約が更新されています。画面を更新してください";

export const consentRequestSchema = z.object({
  /**
   * 同意した規約の版。サーバーのいまの版（TERMS_VERSION）でなければ断る。アプリは組み込んだ版ではなく、
   * GET /api/consent で読んだ版を送るので、型は文字列にする（設計判断 175）
   */
  termsVersion: z
    .string({ error: TERMS_UPDATED_ERROR })
    // 戻り値を boolean と書く（書かないと型の絞り込みとみなされ、型が TERMS_VERSION の値そのものになる）
    .refine((v): boolean => v === TERMS_VERSION, { error: TERMS_UPDATED_ERROR }),
  /**
   * 同意の項目（CONSENT_ITEMS）。LLM事業者への送信はプライバシーポリシーの項目に含める（設計判断 168）。
   * 以前のアプリは llm_data_transfer も送るが、知らないキーは取り除いて受け付ける（z.object の既定）
   */
  agreements: z.object({
    terms: z.literal(true, { error: "利用規約への同意が必要です" }),
    privacy: z.literal(true, {
      error: "プライバシーポリシー（米国のLLM事業者への送信を含む）への同意が必要です",
    }),
    ai_proxy_conversation: z.literal(true, {
      error: "あなたのAIが代わりに会話することへの同意が必要です",
    }),
    conversation_log_sharing: z.literal(true, { error: "会話ログの保存と表示への同意が必要です" }),
    message_review: z.literal(true, { error: "メッセージの確認への同意が必要です" }),
  }),
  /** 友だちからの招待コード（任意。招待リンクから来たときは画面に入っている） */
  inviteCode: z
    .string()
    .trim()
    .max(20)
    .optional()
    .refine((v) => !v || normalizeReferralCode(v) !== null, {
      error: "招待コードは英数字8文字です",
    }),
  /** アプリの広告の来た元（任意。設計判断 129） */
  attribution: signupAttributionSchema.optional(),
});
export type ConsentRequest = z.infer<typeof consentRequestSchema>;

export const consentResponseSchema = z.object({
  consentedAt: z.string(),
  termsVersion: z.string(),
  next: z.string(),
  /** 招待コードを使った結果（使わなかったときは null） */
  referral: z
    .enum(["claimed", "already", "invalid", "self", "too_late", "unavailable"])
    .nullable()
    .optional(),
});
export type ConsentResponse = z.infer<typeof consentResponseSchema>;

// GET /api/consent -------------------------------------------------------------
/**
 * いまの規約の版（Web のサーバーの TERMS_VERSION）。アプリは、組み込んだ版ではなくこの版で
 * 同意済みかを判定し、同意のときに送る（設計判断 175）
 */
export const termsVersionResponseSchema = z.object({
  termsVersion: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});
export type TermsVersionResponse = z.infer<typeof termsVersionResponseSchema>;

// POST /api/area ---------------------------------------------------------------
export const areaRequestSchema = z.object({
  prefecture: prefectureCodeSchema,
});
export type AreaRequest = z.infer<typeof areaRequestSchema>;

export const areaResponseSchema = z.object({
  inServiceArea: z.boolean(),
  status: z.enum(["onboarding", "waitlisted", "active", "paused"]),
  next: z.string(),
});
export type AreaResponse = z.infer<typeof areaResponseSchema>;

// POST /api/age-verifications --------------------------------------------------
/**
 * 書類のとおりの姓・名の1つの欄（設計判断 188）。どの国の文字も使え（漢字・かな・ローマ字など）、
 * 文字のあいだの空白（全角も）・中黒・ハイフン・アポストロフィ・ピリオド・「＝」（カタカナの外国の名前）も
 * 受け付ける。数字と、文字で始まらないものははじく
 */
const PERSON_NAME_PATTERN = /^[\p{L}\p{M}][\p{L}\p{M} \u3000・･'’.\-‐－=＝]*$/u;

function personNamePart({ required }: { required: boolean }) {
  const label = required ? "姓" : "名";
  return z
    .string({ error: `${label}を入れてください` })
    .trim()
    .max(PERSON_NAME_MAX_LENGTH, {
      error: `${label}は${PERSON_NAME_MAX_LENGTH}文字までで入れてください`,
    })
    .refine((v) => !required || v.length > 0, { error: `${label}を入れてください` })
    .refine((v) => v.length === 0 || PERSON_NAME_PATTERN.test(v), {
      error: `${label}は、書類に書かれているとおりに文字で入れてください（数字や記号は使えません）`,
    });
}

/** 書類のとおりの姓（必須。設計判断 188）。Web とアプリのフォームでも、送る前に確かめる */
export const familyNameSchema = personNamePart({ required: true });
/** 書類のとおりの名（書類に名がない方は空。設計判断 188） */
export const givenNameSchema = personNamePart({ required: false });

export const ageVerificationRequestSchema = z
  .object({
    documentType: z.enum(DOCUMENT_TYPE_VALUES, { error: "書類の種類を選んでください" }),
    /** 非公開バケット id-documents にアップロード済みのパス（"<user_id>/<file>"） */
    storagePath: z.string().min(1).max(200),
    /** 顔認証の自撮り（指定のポーズ）。書類と同じバケットの本人フォルダにアップロード済みのパス */
    selfiePath: z.string().min(1, { error: "自撮りを撮影してください" }).max(200),
    /** 書類に記載の生年月日（運営が書類と照合する） */
    birthDate: z.iso
      .date({ error: "生年月日を入力してください" })
      .refine((v) => isAdult(v), { error: "18歳未満の方はご利用いただけません" }),
    /** 書類のとおりの姓（運営が書類と照らし合わせる。審査が済んだら消す。設計判断 188） */
    familyName: familyNameSchema,
    /** 書類のとおりの名（書類に名がない方は空） */
    givenName: givenNameSchema.default(""),
  })
  .refine((v) => v.selfiePath !== v.storagePath, {
    error: "書類とは別に、自撮りを撮影してください",
    path: ["selfiePath"],
  });
export type AgeVerificationRequest = z.infer<typeof ageVerificationRequestSchema>;

export const ageVerificationResponseSchema = z.object({
  id: z.string(),
  status: z.enum(["pending", "approved", "rejected"]),
  next: z.string(),
});
export type AgeVerificationResponse = z.infer<typeof ageVerificationResponseSchema>;

// PUT /api/questionnaire -------------------------------------------------------
export const questionnaireSaveRequestSchema = z.object({
  /** 設問 id → 回答。途中保存のため、変更した設問だけを送ってよい。空の回答は削除扱い */
  answers: z.record(z.string(), z.unknown()),
});
export type QuestionnaireSaveRequest = z.infer<typeof questionnaireSaveRequestSchema>;

export const questionnaireSaveResponseSchema = z.object({
  completed: z.boolean(),
  missing: z.array(z.string()),
  next: z.string(),
});
export type QuestionnaireSaveResponse = z.infer<typeof questionnaireSaveResponseSchema>;

// GET /api/questionnaire/matching-count：保存した条件に合う人数（設計判断 136） ------------------
export const matchingCountResponseSchema = z.object({
  /** 人数。条件がそろっていないとき、下限（MATCHING_COUNT_MIN）より少ないときは null */
  count: z.number().int().nonnegative().nullable(),
});
export type MatchingCountResponse = z.infer<typeof matchingCountResponseSchema>;

// POST /api/agent/generate, POST /api/agent/preview ----------------------------
export const personaSchema = z.object({
  id: z.string(),
  version: z.number().int(),
  personaText: z.string(),
  hardConstraints: z.record(z.string(), z.unknown()),
  style: z.record(z.string(), z.unknown()),
  generator: z.object({ name: z.string(), version: z.string() }),
  createdAt: z.string(),
});
export type Persona = z.infer<typeof personaSchema>;

export const agentGenerateResponseSchema = z.object({
  persona: personaSchema,
  next: z.string(),
});
export type AgentGenerateResponse = z.infer<typeof agentGenerateResponseSchema>;

// POST /api/agent/refresh：質問票があなたのAIより新しければ作り直す
export const agentRefreshResponseSchema = z.object({
  /** 作り直したか（質問票が変わっていなければ false） */
  refreshed: z.boolean(),
  /** すぐの作り直しが1日の上限に当たり、夜の処理に回したとき true（設計判断 153。AGENT_LIMIT_TEXT.deferred を出す） */
  deferred: z.boolean().optional(),
});
export type AgentRefreshResponse = z.infer<typeof agentRefreshResponseSchema>;

export const conversationTurnSchema = z.object({
  turn: z.number().int(),
  speaker: z.enum(["a", "b"]),
  content: z.string(),
});
export type ConversationTurn = z.infer<typeof conversationTurnSchema>;

export const judgmentSchema = z.object({
  decision: z.enum(["ok", "ng"]),
  score: z.number(),
  reasons: z.array(z.string()),
});
export type Judgment = z.infer<typeof judgmentSchema>;

export const agentPreviewResponseSchema = z.object({
  engine: z.object({ name: z.string(), version: z.string() }),
  counterpart: z.object({ displayName: z.string(), summary: z.string() }),
  messages: z.array(conversationTurnSchema),
  judgment: judgmentSchema,
});
export type AgentPreviewResponse = z.infer<typeof agentPreviewResponseSchema>;

// POST /api/contact ------------------------------------------------------------
export const CONTACT_CATEGORIES = [
  { value: "general", label: "サービスについて" },
  { value: "account", label: "登録・ログイン・退会" },
  { value: "safety", label: "安全・トラブル" },
  { value: "privacy", label: "個人情報" },
  { value: "security", label: "セキュリティ（脆弱性の報告）" },
  { value: "feedback", label: "ご意見・ご要望" },
  { value: "other", label: "その他" },
] as const;

export const contactRequestSchema = z.object({
  name: z.string().trim().max(50, { error: "50文字以内で入力してください" }).optional(),
  email: z.email({ error: "メールアドレスの形式が正しくありません" }),
  category: z.enum(["general", "account", "safety", "privacy", "security", "feedback", "other"], {
    error: "種類を選んでください",
  }),
  message: z
    .string()
    .trim()
    .min(10, { error: "10文字以上で入力してください" })
    .max(2000, { error: "2000文字以内で入力してください" }),
});
export type ContactRequest = z.infer<typeof contactRequestSchema>;

// β版の声（設計判断 94） ------------------------------------------------------
/** ホームから送るご意見の種類 */
export const FEEDBACK_CATEGORIES = [
  { value: "usability", label: "使いにくいところ" },
  { value: "feature", label: "ほしい機能" },
  { value: "ai", label: "あなたのAI・AIマッチング" },
  { value: "other", label: "その他" },
] as const;
const FEEDBACK_CATEGORY_VALUES = ["usability", "feature", "ai", "other"] as const;

/** 本マッチングのあとの一言：AIどうしの会話は、お相手を選ぶのに役立ったか（5段階） */
export const AFTER_MATCH_QUESTION = "AIどうしの会話は、お相手を選ぶのに役立ちましたか？";
export const AFTER_MATCH_RATING_LABELS = {
  1: "まったく役立たなかった",
  2: "あまり役立たなかった",
  3: "どちらとも言えない",
  4: "わりと役立った",
  5: "とても役立った",
} as const;

/** 退会の理由（いくつでも選べる。選ばなくても退会できる） */
export const WITHDRAWAL_REASONS = [
  { value: "found_here", label: "Sakini でお相手が見つかった" },
  { value: "found_elsewhere", label: "ほかでお相手が見つかった" },
  { value: "few_matches", label: "AIマッチングが少ない" },
  { value: "poor_matches", label: "紹介されるお相手が合わない" },
  { value: "ai_not_like_me", label: "あなたのAIが自分らしくない" },
  { value: "price", label: "料金が合わない" },
  { value: "hard_to_use", label: "使い方が分かりにくい" },
  { value: "safety", label: "安全面が心配" },
  { value: "break", label: "しばらく休みたい" },
  { value: "other", label: "その他" },
] as const;
const WITHDRAWAL_REASON_VALUES = [
  "found_here",
  "found_elsewhere",
  "few_matches",
  "poor_matches",
  "ai_not_like_me",
  "price",
  "hard_to_use",
  "safety",
  "break",
  "other",
] as const;
export type WithdrawalReason = (typeof WITHDRAWAL_REASON_VALUES)[number];

// POST /api/feedback -----------------------------------------------------------
export const feedbackRequestSchema = z.discriminatedUnion("source", [
  z.object({
    source: z.literal("home"),
    category: z.enum(FEEDBACK_CATEGORY_VALUES, { error: "種類を選んでください" }),
    body: z
      .string()
      .trim()
      .min(5, { error: "5文字以上で入力してください" })
      .max(1000, { error: "1000文字以内で入力してください" }),
  }),
  z.object({
    source: z.literal("after_match"),
    matchId: z.uuid(),
    /** 答えないときは null（次から聞かない） */
    rating: z.number().int().min(1).max(5).nullable(),
    body: z.string().trim().max(500, { error: "500文字以内で入力してください" }).optional(),
  }),
]);
export type FeedbackRequest = z.infer<typeof feedbackRequestSchema>;

// POST /api/account/delete -----------------------------------------------------
/**
 * アプリが送る端末の識別子（不正な複数アカウントの検出。設計判断 100）。
 * Android の端末 ID（ANDROID_ID）。サーバーは鍵付きのハッシュにしてから残す
 */
export const deviceReportSchema = z.object({
  platform: z.enum(["android", "ios"]),
  deviceId: z
    .string()
    .trim()
    .min(8)
    .max(128)
    .regex(/^[\w-]+$/),
});
export type DeviceReportRequest = z.infer<typeof deviceReportSchema>;

// POST・DELETE /api/account/push-token -----------------------------------------------
/**
 * アプリのプッシュ通知の宛先（Expo の push token。設計判断 102）。形は Expo の公式のサーバー用 SDK の
 * isExpoPushToken と同じ（ExponentPushToken[…]・ExpoPushToken[…]、または UUID の形）
 */
export function isExpoPushToken(token: string): boolean {
  return (
    /^(?:ExponentPushToken|ExpoPushToken)\[[^[\]\s]{1,180}\]$/.test(token) ||
    /^[a-z\d]{8}-[a-z\d]{4}-[a-z\d]{4}-[a-z\d]{4}-[a-z\d]{12}$/i.test(token)
  );
}

/** アプリの宛先（Expo）か、iPhone の Web の宛先（設計判断 252） */
const pushTokenSchema = z
  .string()
  .trim()
  .max(WEB_PUSH_TOKEN_MAX_LENGTH)
  .refine(
    (token) =>
      token.startsWith(WEB_PUSH_PREFIX)
        ? parseWebPushToken(token) !== null
        : token.length <= 200 && isExpoPushToken(token),
    { error: "プッシュ通知の宛先の形が正しくありません" },
  );

export const pushTokenRequestSchema = z
  .object({
    token: pushTokenSchema,
    platform: z.enum(["android", "ios", "web"]),
  })
  .refine((v) => (v.platform === "web") === v.token.startsWith(WEB_PUSH_PREFIX), {
    path: ["platform"],
    error: "端末の種類と宛先の形が合いません",
  });
export type PushTokenRequest = z.infer<typeof pushTokenRequestSchema>;

export const pushTokenDeleteRequestSchema = z.object({ token: pushTokenSchema });
export type PushTokenDeleteRequest = z.infer<typeof pushTokenDeleteRequestSchema>;

/** 運営が、止めた紹介の特典を渡すか取り消すか（設計判断 100） */
export const adminReferralDecisionSchema = z.object({
  decision: z.enum(["release", "cancel"]),
});
export type AdminReferralDecisionRequest = z.infer<typeof adminReferralDecisionSchema>;

export const accountDeleteRequestSchema = z.object({
  acknowledged: z.literal(true, { error: "確認のチェックを入れてください" }),
  /** 退会の理由（任意。利用者と結び付けずに残す。設計判断 94） */
  reasons: z
    .array(z.enum(WITHDRAWAL_REASON_VALUES))
    .max(WITHDRAWAL_REASON_VALUES.length)
    .optional(),
  comment: z.string().trim().max(500, { error: "500文字以内で入力してください" }).optional(),
});
export type AccountDeleteRequest = z.infer<typeof accountDeleteRequestSchema>;

// POST /api/account/withdrawal-choice -------------------------------------------
/** 退会の手前の画面で選ばれたもの（利用者と結び付けずに数える。設計判断 125） */
export const withdrawalChoiceRequestSchema = z.object({
  choice: z.enum(WITHDRAWAL_CHOICES, { error: "選んだものが正しくありません" }),
});
export type WithdrawalChoiceRequest = z.infer<typeof withdrawalChoiceRequestSchema>;

// PATCH /api/settings ----------------------------------------------------------
export const settingsUpdateRequestSchema = z
  .object({
    emailNotifications: z.boolean().optional(),
    /** アプリのプッシュ通知（設計判断 102） */
    pushNotifications: z.boolean().optional(),
    agentPaused: z.boolean().optional(),
    /** さがすに出るか（設計判断 122。オフにすると、自分もさがすを使えない） */
    discoverable: z.boolean().optional(),
    /** 研究・分析への協力（設計判断 147。既定はオン） */
    researchParticipation: z.boolean().optional(),
    /** 提案のお相手が、自分の AI と話せるか（AIとの会話。設計判断 190。既定はオン） */
    aiChatOpen: z.boolean().optional(),
    /** 毎晩の自動のAIマッチングを受けるか（設計判断 197。既定はオン） */
    autoMatching: z.boolean().optional(),
  })
  .refine(
    (v) =>
      v.emailNotifications !== undefined ||
      v.pushNotifications !== undefined ||
      v.agentPaused !== undefined ||
      v.discoverable !== undefined ||
      v.researchParticipation !== undefined ||
      v.aiChatOpen !== undefined ||
      v.autoMatching !== undefined,
    { error: "変更する項目がありません" },
  );
export type SettingsUpdateRequest = z.infer<typeof settingsUpdateRequestSchema>;

export const settingsResponseSchema = z.object({
  emailNotifications: z.boolean(),
  pushNotifications: z.boolean(),
  discoverable: z.boolean(),
  researchParticipation: z.boolean(),
  aiChatOpen: z.boolean(),
  /**
   * 毎晩の自動のAIマッチングを受けるか（設計判断 197）。前の版のサーバーは返さないので、
   * ないときはオン（既定）として読む（アプリが先に新しくなっても、設定を保存できるように）
   */
  autoMatching: z.boolean().default(true),
  status: z.string(),
});
export type SettingsResponse = z.infer<typeof settingsResponseSchema>;

// GET・PUT・PATCH・DELETE /api/location（位置情報。設計判断 118、docs/location.md） -------------------
/**
 * 端末の中で丸めたマスの番号だけを受け取る。ほかの項目（正確な緯度・経度など）が付いていたら受け付けない
 * （うっかり送られても保存しないよう、ここで止める）
 */
export const locationCellSchema = z.strictObject({
  lat: z
    .number()
    .int()
    .min(LOCATION_CELL_RANGE.lat.min, { error: "日本の中でだけ使えます" })
    .max(LOCATION_CELL_RANGE.lat.max, { error: "日本の中でだけ使えます" }),
  lng: z
    .number()
    .int()
    .min(LOCATION_CELL_RANGE.lng.min, { error: "日本の中でだけ使えます" })
    .max(LOCATION_CELL_RANGE.lng.max, { error: "日本の中でだけ使えます" }),
});

export const locationUpdateRequestSchema = z.strictObject({
  cell: locationCellSchema,
  /** はじめて使うときの同意（説明を読んで「位置情報を使う」を押した）。更新のときは要らない */
  agreed: z.literal(true).optional(),
});
export type LocationUpdateRequest = z.infer<typeof locationUpdateRequestSchema>;

/** お相手の条件「○km以内」（null はこだわらない） */
export const maxDistanceKmSchema = z
  .number()
  .refine((km) => (MAX_DISTANCE_OPTIONS as readonly number[]).includes(km), {
    error: "選べる距離から選んでください",
  })
  .nullable();

export const locationConditionRequestSchema = z.strictObject({
  maxDistanceKm: maxDistanceKmSchema,
});
export type LocationConditionRequest = z.infer<typeof locationConditionRequestSchema>;

/** 今の設定。場所（マス）は本人にも返さない */
export const locationStatusSchema = z.object({
  enabled: z.boolean(),
  maxDistanceKm: z.number().nullable(),
  updatedAt: z.string().nullable(),
});
export type LocationStatus = z.infer<typeof locationStatusSchema>;

// GET /api/discover・GET/POST /api/picks（さがす。設計判断 122） -------------------------------------
/** 問い合わせ（?minAge=&maxAge=&prefecture=&page=）の数字。空は指定なしにする */
function optionalQueryInt(min: number, max: number, message: string) {
  return z.preprocess(
    (v) => (v === "" || v === null ? undefined : v),
    z.coerce
      .number({ error: message })
      .int({ error: message })
      .min(min, { error: message })
      .max(max, {
        error: message,
      })
      .optional(),
  );
}

const ageMessage = `年齢は${DISCOVER_AGE_RANGE.min}〜${DISCOVER_AGE_RANGE.max}の数字で選んでください`;

export const discoverQuerySchema = z
  .object({
    minAge: optionalQueryInt(DISCOVER_AGE_RANGE.min, DISCOVER_AGE_RANGE.max, ageMessage),
    maxAge: optionalQueryInt(DISCOVER_AGE_RANGE.min, DISCOVER_AGE_RANGE.max, ageMessage),
    prefecture: z.preprocess(
      (v) => (v === "" || v === null ? undefined : v),
      prefectureCodeSchema.optional(),
    ),
    page: optionalQueryInt(0, DISCOVER_MAX_PAGE, "ページが正しくありません"),
  })
  .refine((v) => v.minAge === undefined || v.maxAge === undefined || v.minAge <= v.maxAge, {
    error: "年齢の範囲が正しくありません",
    path: ["maxAge"],
  });
export type DiscoverQuery = z.infer<typeof discoverQuerySchema>;

/** ぼかした写真（data URL）。ほかの形の URL は受け付けない */
const photoPreviewSchema = z.string().refine(isPhotoPreview).nullable();

export const discoverItemSchema = z.object({
  userId: z.string(),
  displayName: z.string().nullable(),
  age: z.number().nullable(),
  /** 居住地の名前（例：東京都） */
  prefecture: z.string().nullable(),
  /** AI がまとめた紹介文（あなたのAIの人物像）の冒頭 */
  intro: z.string().nullable(),
  /** あなたのAIの趣味・人生で大切にしていること（表示名） */
  interests: z.array(z.string()),
  priorities: z.array(z.string()),
  /** 結婚についての考え（表示名） */
  marriageIntent: z.string().nullable(),
  /** 小さくぼかした写真（data URL）。写真がなければ null */
  photo: photoPreviewSchema,
  /** 選んで、今夜の会話を待っている */
  picked: z.boolean(),
});
export type DiscoverItem = z.infer<typeof discoverItemSchema>;

export const discoverResponseSchema = z.object({
  state: z.enum(DISCOVER_STATES),
  items: z.array(discoverItemSchema),
  /** 次のページ（なければ null） */
  nextPage: z.number().nullable(),
  /** 1日に選べる人数と、今日あと何人選べるか（日本時間の0時に戻る。ログインボーナスを除く） */
  dailyPicks: z.number(),
  picksLeft: z.number(),
  /** ログインボーナスの残りと上限（今日の人数を使い切ったあとに使う。設計判断 123） */
  bonusPicks: z.number(),
  maxBonusPicks: z.number(),
});
export type DiscoverResponse = z.infer<typeof discoverResponseSchema>;

// POST /api/discover/bonus ------------------------------------------------------
/** ログインボーナス：その日に初めて開いたときに、さがすで選べる人数が1人分たまる（設計判断 123） */
export const discoverBonusResponseSchema = z.object({
  /** 今回たまったか（同じ日の2回目・上限・さがすを使えないときは false） */
  granted: z.boolean(),
  bonusPicks: z.number(),
  maxBonusPicks: z.number(),
});
export type DiscoverBonusResponse = z.infer<typeof discoverBonusResponseSchema>;

export const pickRequestSchema = z.object({
  targetId: z.uuid({ error: "お相手が正しくありません" }),
});
export type PickRequest = z.infer<typeof pickRequestSchema>;

export const pickResponseSchema = z.object({
  pickId: z.string(),
  /** 今日の残り（ログインボーナスを除く）と、ログインボーナスの残り */
  picksLeft: z.number(),
  bonusPicks: z.number(),
});
export type PickResponse = z.infer<typeof pickResponseSchema>;

export const pickItemSchema = z.object({
  id: z.string(),
  displayName: z.string().nullable(),
  age: z.number().nullable(),
  prefecture: z.string().nullable(),
  photo: photoPreviewSchema,
  status: z.enum(PICK_STATUSES),
  createdAt: z.string(),
  /** AIマッチングしたときの提案（お相手の画面へ進める） */
  proposalId: z.string().nullable(),
});
export type PickItem = z.infer<typeof pickItemSchema>;

export const picksResponseSchema = z.object({ items: z.array(pickItemSchema) });
export type PicksResponse = z.infer<typeof picksResponseSchema>;

// POST /api/proposals/{id}/respond ---------------------------------------------
/** 本人らしさ（あなたのAIの会話がどのくらい自分らしかったか）の5段階評価 */
export const LIKENESS_RATING_LABELS = {
  1: "まったく自分らしくない",
  2: "あまり自分らしくない",
  3: "どちらとも言えない",
  4: "わりと自分らしい",
  5: "とても自分らしい",
} as const;

export const proposalRespondRequestSchema = z.object({
  decision: z.enum(["accepted", "declined"], { error: "回答を選んでください" }),
  likenessRating: z
    .number({ error: "本人らしさを選んでください" })
    .int()
    .min(1, { error: "本人らしさを選んでください" })
    .max(5, { error: "本人らしさを選んでください" }),
});
export type ProposalRespondRequest = z.infer<typeof proposalRespondRequestSchema>;

export const proposalRespondResponseSchema = z.object({
  status: z.enum(["accepted", "declined", "expired"]),
  /** 双方が「いいね」してマッチングが成立したときだけ入る */
  matchId: z.string().nullable(),
});
export type ProposalRespondResponse = z.infer<typeof proposalRespondResponseSchema>;

// GET・POST /api/proposals/{id}/ai-chat、PUT /api/proposals/{id}/ai-chat/enjoyed --------------
// AIとの会話（設計判断 190）：提案のお相手の AI に質問する。会話はお相手（持ち主）が読める
export const aiChatQuestionRequestSchema = z.object({
  question: z
    .string({ error: "質問を入力してください" })
    .trim()
    .min(1, { error: "質問を入力してください" })
    .max(AI_CHAT_QUESTION_MAX, { error: AI_CHAT_ERROR_TEXT.questionLength }),
});
export type AiChatQuestionRequest = z.infer<typeof aiChatQuestionRequestSchema>;

/** 質問と AI の返事（返事を作っている間は answer と answeredAt が null） */
export const aiChatTurnSchema = z.object({
  id: z.number().int(),
  question: z.string(),
  answer: z.string().nullable(),
  createdAt: z.string(),
  answeredAt: z.string().nullable(),
});
export type AiChatTurn = z.infer<typeof aiChatTurnSchema>;

/** 今日話した回数（このお相手の AI と）と人数。上限は運営が変えられる（日本時間の0時に戻る） */
export const aiChatUsageSchema = z.object({
  turnsToday: z.number().int(),
  turnsPerDay: z.number().int(),
  peopleToday: z.number().int(),
  peoplePerDay: z.number().int(),
});
export type AiChatUsage = z.infer<typeof aiChatUsageSchema>;

export const aiChatResponseSchema = z.object({
  /** 自分が、お相手の AI と話す */
  talk: z.object({
    /** 運営がこの機能を使えるようにしているか（false なら、話す画面を出さない） */
    enabled: z.boolean(),
    /** いま話せるか（話せない理由は分けて返さない） */
    available: z.boolean(),
    /** 「楽しかった」を付けたか */
    enjoyed: z.boolean(),
    /** これまでの質問と返事（古い順） */
    turns: z.array(aiChatTurnSchema),
    usage: aiChatUsageSchema,
  }),
  /** お相手が、自分の AI と話した会話（返事が済んだもの。運営が確かめる内容が見つかった質問は除く。古い順） */
  received: z.array(aiChatTurnSchema),
});
export type AiChatResponse = z.infer<typeof aiChatResponseSchema>;

export const aiChatSendResponseSchema = z.object({
  turn: aiChatTurnSchema,
  usage: aiChatUsageSchema,
});
export type AiChatSendResponse = z.infer<typeof aiChatSendResponseSchema>;

/** 「楽しかった」を付ける・外す（返事が1つ以上ある会話だけ） */
export const aiChatEnjoyedRequestSchema = z.object({ enjoyed: z.boolean() });
export type AiChatEnjoyedRequest = z.infer<typeof aiChatEnjoyedRequestSchema>;

export const aiChatEnjoyedResponseSchema = z.object({ enjoyed: z.boolean() });
export type AiChatEnjoyedResponse = z.infer<typeof aiChatEnjoyedResponseSchema>;

// POST /api/reports、POST /api/blocks ------------------------------------------
export const reportRequestSchema = z
  .object({
    reportedId: z.uuid({ error: "相手が正しくありません" }),
    /** マッチ後のメッセージについての通報なら、そのマッチ（運営はこのマッチのメッセージだけを読む） */
    matchId: z.uuid().optional(),
    /** 通報の種類（設計判断 75。18歳未満の疑いは運営が急いで確かめる） */
    category: z.enum(REPORT_CATEGORY_VALUES, { error: "通報の理由を選んでください" }),
    /** くわしい内容（「その他」のときは必須。空なら送らない） */
    reason: z.string().trim().max(2000, { error: "2000文字以内で入力してください" }).optional(),
    /** 通報と同時にブロックする */
    block: z.boolean(),
  })
  .refine((v) => !reportNeedsReason(v.category) || Boolean(v.reason), {
    error: "「その他」のときは、くわしい内容を入力してください",
    path: ["reason"],
  });
export type ReportRequest = z.infer<typeof reportRequestSchema>;

// POST /api/ai-reports：AI が作った内容の報告（設計判断 74） ----------------------
const aiReportDetail = {
  category: z.enum(AI_REPORT_CATEGORY_VALUES, { error: "報告の理由を選んでください" }),
  /** くわしい内容（任意） */
  detail: z.string().trim().max(1000, { error: "1000文字以内で入力してください" }).optional(),
};
const aiReportExcerpt = z
  .string()
  .trim()
  .min(1, { error: "報告する内容がありません" })
  .max(AI_REPORT_EXCERPT_MAX, { error: "報告する内容が長すぎます" });

export const aiReportRequestSchema = z.discriminatedUnion("source", [
  /** AIどうしの会話。内容はサーバーが会話ログから写す（当事者だけが読める） */
  z.object({
    source: z.literal("conversation"),
    sessionId: z.uuid({ error: "会話が正しくありません" }),
    /** どの発言か（なければ会話全体） */
    turn: z.number().int().min(0).optional(),
    ...aiReportDetail,
  }),
  /** お相手の自己紹介（AI がまとめたもの）。どの提案の会話かと、画面に出ていた内容を送る */
  z.object({
    source: z.literal("profile"),
    sessionId: z.uuid({ error: "会話が正しくありません" }),
    excerpt: aiReportExcerpt,
    ...aiReportDetail,
  }),
  /** あなたのAIのサンプル会話（保存しないので、画面に出ていた内容を送る） */
  z.object({ source: z.literal("preview"), excerpt: aiReportExcerpt, ...aiReportDetail }),
  /** あなたのAIの設定（AI が作った自己紹介） */
  z.object({ source: z.literal("persona"), excerpt: aiReportExcerpt, ...aiReportDetail }),
  /**
   * AIとの会話（設計判断 190）の、AI の返事。話した人と、AI の持ち主が報告できる。
   * 内容はサーバーが、報告した人が読める会話（RLS）から写す
   */
  z.object({
    source: z.literal("ai_chat"),
    turnId: z.number({ error: "会話が正しくありません" }).int().positive(),
    ...aiReportDetail,
  }),
]);
export type AiReportRequest = z.infer<typeof aiReportRequestSchema>;

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
/** 報告する AI の内容（画面が渡す。理由とくわしい内容は、報告の欄で利用者が選ぶ） */
export type AiReportTarget = DistributiveOmit<AiReportRequest, "category" | "detail">;

export const blockRequestSchema = z.object({
  blockedId: z.uuid({ error: "相手が正しくありません" }),
});
export type BlockRequest = z.infer<typeof blockRequestSchema>;

// GET /api/blocks、DELETE /api/blocks/{userId}、/api/discover/hidden（設計判断 182） -----
/** ブロックした人・さがすで非表示にした人の一覧の1行（ニックネームと、ブロック・非表示にした日時） */
export const blockListItemSchema = z.object({
  userId: z.string(),
  /** ニックネーム（運営が非表示にした名前などは null） */
  displayName: z.string().nullable(),
  /** ブロック・非表示にした日時 */
  createdAt: z.string(),
});
export type BlockListItem = z.infer<typeof blockListItemSchema>;

/** ブロックした人・さがすで非表示にした人の一覧（新しい順に200人まで。退会した人は出さない） */
export const blockListResponseSchema = z.object({ items: z.array(blockListItemSchema) });
export type BlockListResponse = z.infer<typeof blockListResponseSchema>;

/** さがすで非表示にする（一覧に今出ている人だけ） */
export const discoverHideRequestSchema = z.object({
  userId: z.uuid({ error: "お相手が正しくありません" }),
});
export type DiscoverHideRequest = z.infer<typeof discoverHideRequestSchema>;

// GET・POST /api/acquaintances、DELETE /api/acquaintances/{id}（知り合いを避ける。設計判断 207） ---------
/**
 * 知り合いを避けるための名前の登録。名前はサーバーが表記の揺れをならし、鍵付きの符号にしてから残す
 * （名前そのものは残さない）。短すぎる名前と「会社」「大学」だけのような名前は、Web とアプリのフォームでも、
 * 送る前にはじく
 */
export const acquaintanceRequestSchema = z.object({
  kind: z.enum(ACQUAINTANCE_KINDS, { error: ACQUAINTANCE_TEXT.errors.kind }),
  name: z
    .string({ error: ACQUAINTANCE_TEXT.errors.empty })
    .trim()
    .min(1, { error: ACQUAINTANCE_TEXT.errors.empty })
    .max(ACQUAINTANCE_NAME_MAX_LENGTH, { error: ACQUAINTANCE_TEXT.errors.tooLong })
    .refine((v) => v.length === 0 || !acquaintanceNameTooShort(v), {
      error: ACQUAINTANCE_TEXT.errors.tooShort,
    })
    .refine((v) => v.length === 0 || !acquaintanceNameIsGeneric(v), {
      error: ACQUAINTANCE_TEXT.errors.generic,
    }),
});
export type AcquaintanceRequest = z.infer<typeof acquaintanceRequestSchema>;

/** 登録の一覧の1行（種類と登録した日時だけ。名前と符号は、本人にも返さない） */
export const acquaintanceItemSchema = z.object({
  id: z.string(),
  kind: z.enum(ACQUAINTANCE_KINDS),
  createdAt: z.string(),
});
export type AcquaintanceItem = z.infer<typeof acquaintanceItemSchema>;

/** 本人の登録の一覧（古い順）と、登録できる数 */
export const acquaintanceListResponseSchema = z.object({
  items: z.array(acquaintanceItemSchema),
  max: z.number().int(),
});
export type AcquaintanceListResponse = z.infer<typeof acquaintanceListResponseSchema>;

/** 登録した1行（同じ名前の人がいるかは返さない） */
export const acquaintanceCreateResponseSchema = z.object({ item: acquaintanceItemSchema });
export type AcquaintanceCreateResponse = z.infer<typeof acquaintanceCreateResponseSchema>;

// POST /api/voice-requests（「私らしくない」。設計判断 251） ----------------------------------------------
export const voiceRequestSchema = z.object({
  sessionId: z.uuid({ error: VOICE_REQUEST_TEXT.notFound }),
  turn: z.number({ error: VOICE_REQUEST_TEXT.notFound }).int().min(0).max(1000),
  request: z
    .string({ error: VOICE_REQUEST_TEXT.empty })
    .transform((v) => v.replace(/\s+/g, " ").trim())
    .pipe(
      z
        .string()
        .min(1, { error: VOICE_REQUEST_TEXT.empty })
        .max(VOICE_REQUEST_MAX_LENGTH, { error: VOICE_REQUEST_TEXT.tooLong })
        .refine((v) => v.length === 0 || !isMeaninglessText(v), { error: MEANINGLESS_ANSWER_TEXT }),
    ),
});
export type VoiceRequest = z.infer<typeof voiceRequestSchema>;

// POST /api/billing/checkout、POST /api/billing/portal -------------------------
/**
 * 有料会員の申し込み。returnTo は支払いの後に戻る画面（サイト内のパスだけ）。
 * months はプランの期間（1・3・6・12か月。省くと月額。設計判断 131）
 */
export const billingCheckoutRequestSchema = z.object({
  returnTo: z.string().trim().max(200).optional(),
  months: z.literal(MEMBERSHIP_PLAN_MONTHS, { error: "プランを選んでください。" }).optional(),
});
export type BillingCheckoutRequest = z.infer<typeof billingCheckoutRequestSchema>;

/** 決済サービスの画面（Stripe Checkout・カスタマーポータル）の URL */
export const billingSessionResponseSchema = z.object({ url: z.url() });
export type BillingSessionResponse = z.infer<typeof billingSessionResponseSchema>;

// GET /api/billing/google-play/account、POST /api/billing/google-play/purchases -------
// アプリ（Android）の有料会員は Google Play の定期購入（設計判断 106）
/** 定期購入を始めるときに使う商品の ID と、購入に付ける ID（obfuscatedAccountId。利用者ごとのランダムな値） */
export const googlePlayAccountResponseSchema = z.object({
  productId: z.string().min(1),
  accountId: z.uuid(),
});
export type GooglePlayAccountResponse = z.infer<typeof googlePlayAccountResponseSchema>;

/** 購入の後に、サーバーで確かめて有料会員にする（Google Play の購入トークン） */
export const googlePlayPurchaseRequestSchema = z.object({
  productId: z.string().trim().min(1).max(200),
  purchaseToken: z
    .string()
    .trim()
    .min(1, { error: "購入の情報がありません" })
    .max(1000, { error: "購入の情報が正しくありません" }),
});
export type GooglePlayPurchaseRequest = z.infer<typeof googlePlayPurchaseRequestSchema>;

/** 確かめた後の有料会員の状態（subscribed が true ならメッセージを使える） */
export const googlePlayPurchaseResponseSchema = z.object({
  status: z.string(),
  subscribed: z.boolean(),
});
export type GooglePlayPurchaseResponse = z.infer<typeof googlePlayPurchaseResponseSchema>;

// GET /api/referrals/me ---------------------------------------------------------
export const referralSummarySchema = z.object({
  code: z.string(),
  url: z.url(),
  /** 紹介した友だち：成立した人数と、登録の手続き中の人数 */
  invited: z.object({ qualified: z.number().int(), pending: z.number().int() }),
  /** 今月、紹介した人として受け取った特典の数と上限 */
  rewardedThisMonth: z.number().int(),
  monthlyLimit: z.number().int(),
  /** 1か月無料の特典：まだ使っていない数と、使った数 */
  freeMonths: z.object({ pending: z.number().int(), applied: z.number().int() }),
  /** AIの会話が増える特典の期限（なければ null） */
  aiBonusUntil: z.string().nullable(),
});
export type ReferralSummary = z.infer<typeof referralSummarySchema>;

// 共通：成功だけを返すレスポンス ---------------------------------------------------
export const okResponseSchema = z.object({ ok: z.literal(true) });
export type OkResponse = z.infer<typeof okResponseSchema>;

// 管理画面 ----------------------------------------------------------------------
export const adminReviewRequestSchema = z
  .object({
    decision: z.enum(["approved", "rejected"]),
    rejectReason: z.string().trim().max(500).optional(),
  })
  .refine((v) => v.decision === "approved" || (v.rejectReason ?? "").length > 0, {
    error: "却下の理由を入力してください",
    path: ["rejectReason"],
  });
export type AdminReviewRequest = z.infer<typeof adminReviewRequestSchema>;

export const adminAreasRequestSchema = z.object({
  prefectures: z
    .array(prefectureCodeSchema)
    .min(1, { error: "1つ以上選んでください" })
    .refine((arr) => new Set(arr).size === arr.length, { error: "重複があります" }),
});
export type AdminAreasRequest = z.infer<typeof adminAreasRequestSchema>;

export const adminAreasResponseSchema = z.object({
  prefectures: z.array(z.string()),
  notifiedWaitlistUsers: z.number().int(),
});
export type AdminAreasResponse = z.infer<typeof adminAreasResponseSchema>;

export const adminPhaseRequestSchema = z.object({
  phase: z.enum(SERVICE_PHASES, { error: "段階を選んでください" }),
  /** 登録している利用者にメールで知らせる（β版の開始と正式公開のとき） */
  notify: z.boolean(),
});
export type AdminPhaseRequest = z.infer<typeof adminPhaseRequestSchema>;

export const adminPhaseResponseSchema = z.object({
  phase: z.enum(SERVICE_PHASES),
  previous: z.enum(SERVICE_PHASES),
  notifiedUsers: z.number().int(),
});
export type AdminPhaseResponse = z.infer<typeof adminPhaseResponseSchema>;

/** 事前登録の間の挙動テスト（設計判断 141）を入り切りする */
export const adminTestMatchingRequestSchema = z.object({ enabled: z.boolean() });
export type AdminTestMatchingRequest = z.infer<typeof adminTestMatchingRequestSchema>;

/** 挙動テストのテスト用アカウントを、登録したメールアドレスで指定する */
export const adminTesterRequestSchema = z.object({
  email: z.email({ error: "メールアドレスの形式が正しくありません" }),
});
export type AdminTesterRequest = z.infer<typeof adminTesterRequestSchema>;

export const adminReportResolveRequestSchema = z
  .object({
    decision: z.enum(["resolved", "dismissed"]),
    /** 通報された利用者を利用停止にする（マッチを終了し、提案を期限切れにする） */
    suspendUser: z.boolean(),
  })
  .refine((v) => !(v.decision === "dismissed" && v.suspendUser), {
    error: "問題なしとして閉じるときは、利用停止にできません",
    path: ["suspendUser"],
  });
export type AdminReportResolveRequest = z.infer<typeof adminReportResolveRequestSchema>;

/** 注意が出たメッセージの確認（設計判断 79）。ok：問題なし、hidden：非表示にする（元の本文は運営だけが見られる） */
export const adminMessageCautionReviewRequestSchema = z.object({
  decision: z.enum(["ok", "hidden"]),
});
export type AdminMessageCautionReviewRequest = z.infer<
  typeof adminMessageCautionReviewRequestSchema
>;

/** AI が作った内容の報告の対応（設計判断 74）。AI の直しは報告の内容をもとに別に行う */
export const adminAiReportResolveRequestSchema = z.object({
  decision: z.enum(["resolved", "dismissed"]),
});
export type AdminAiReportResolveRequest = z.infer<typeof adminAiReportResolveRequestSchema>;

/**
 * 会話の不適切な内容（判定の AI が見つけたもの。設計判断 101）の対応。
 * 対応済み（必要なら、発言した AI の本人を利用停止）か、問題なしとして閉じる
 */
export const adminConversationFlagResolveRequestSchema = z
  .object({
    decision: z.enum(["resolved", "dismissed"]),
    /** 発言した AI の本人を利用停止にする（マッチを終了し、提案を期限切れにする） */
    suspendUser: z.boolean(),
  })
  .refine((v) => !(v.decision === "dismissed" && v.suspendUser), {
    error: "問題なしとして閉じるときは、利用停止にできません",
    path: ["suspendUser"],
  });
export type AdminConversationFlagResolveRequest = z.infer<
  typeof adminConversationFlagResolveRequestSchema
>;

// PUT /api/admin/ai-chat、POST /api/admin/ai-chat-flags/{id}/resolve（AIとの会話。設計判断 190） ---
/** AIとの会話を使えるようにするか（service_settings.ai_chat_enabled） */
export const adminAiChatSettingsRequestSchema = z.object({ enabled: z.boolean() });
export type AdminAiChatSettingsRequest = z.infer<typeof adminAiChatSettingsRequestSchema>;

/**
 * AIとの会話の確かめ（話す人の質問に見つかった内容）の対応。会話の不適切な内容と同じ形
 * （対応済み・質問した人を利用停止して対応済み・問題なし）
 */
export const adminAiChatFlagResolveRequestSchema = adminConversationFlagResolveRequestSchema;
export type AdminAiChatFlagResolveRequest = AdminConversationFlagResolveRequest;

// POST /api/admin/moderation ---------------------------------------------------
/** 運営による非表示（設計判断 65）。メッセージは元に戻せる */
export const MODERATION_ACTIONS = [
  "hide_message",
  "restore_message",
  "hide_photo",
  "reset_display_name",
  "request_reverification",
] as const;
export type ModerationAction = (typeof MODERATION_ACTIONS)[number];

export const MODERATION_ACTION_LABELS: Record<ModerationAction, string> = {
  hide_message: "メッセージを非表示",
  restore_message: "メッセージを元に戻す",
  hide_photo: "写真を非表示",
  reset_display_name: "ニックネームを初期化",
  request_reverification: "本人確認のやり直しを依頼",
};

/** 非表示にしたメッセージの本文（DB 関数 hidden_message_body と同じ） */
export const HIDDEN_MESSAGE_BODY = "このメッセージは運営が非表示にしました";

export const adminModerationRequestSchema = z.object({
  action: z.enum(MODERATION_ACTIONS),
  /** メッセージ・写真の ID、または表示名を初期化する・本人確認のやり直しを頼む利用者の ID */
  targetId: z.uuid(),
  /** 対応のもとになった通報 */
  reportId: z.uuid().optional(),
  reason: z.string().trim().min(1).max(500).optional(),
});
export type AdminModerationRequest = z.infer<typeof adminModerationRequestSchema>;

// POST /api/admin/notices ------------------------------------------------------
/** 障害などのお知らせ（設計判断 69）。出すと、終わりにするまでトップとログイン後の画面の上部に出る */
export const adminSiteNoticeRequestSchema = z.object({
  title: z.string().trim().min(1).max(60),
  body: z.string().trim().min(1).max(1000),
});
export type AdminSiteNoticeRequest = z.infer<typeof adminSiteNoticeRequestSchema>;

export const adminSiteNoticeResponseSchema = z.object({ id: z.uuid() });
export type AdminSiteNoticeResponse = z.infer<typeof adminSiteNoticeResponseSchema>;

// POST /api/admin/notices/{id}/email ---------------------------------------------
/** お知らせをメールで知らせた人数（利用中・お休み中の全員。メールの通知の設定によらない） */
export const adminSiteNoticeEmailResponseSchema = z.object({
  sent: z.number().int().nonnegative(),
});
export type AdminSiteNoticeEmailResponse = z.infer<typeof adminSiteNoticeEmailResponseSchema>;
