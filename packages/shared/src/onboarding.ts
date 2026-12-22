import { TERMS_VERSION } from "./constants/legal";
import type { ProfileStatus, ReviewStatus } from "./constants/labels";

/**
 * 画面のパス。設計書「画面一覧」に対応する。
 */
export const PATHS = {
  top: "/",
  login: "/login",
  onboarding: "/onboarding",
  /**
   * メールアドレスの登録（LINE・X など、メールアドレスを受け取れないログインで入った人が、手続きの前に通る。
   * 設計判断 211）
   */
  email: "/onboarding/email",
  consent: "/onboarding/consent",
  area: "/onboarding/area",
  waitlist: "/waitlist",
  age: "/onboarding/age",
  profile: "/onboarding/profile",
  agent: "/onboarding/agent",
  home: "/home",
  /** さがす（本人が選んだお相手とも、その夜に AI が話す。設計判断 122） */
  discover: "/discover",
  proposals: "/proposals",
  messages: "/messages",
  mypage: "/mypage",
  /** ご意見を送る（β版の声。設計判断 94） */
  feedback: "/feedback",
  settings: "/settings",
  /** ブロック・非表示にした人（解除と、表示に戻す。設計判断 182） */
  blocks: "/settings/blocks",
  /** 知り合いを避ける（会社・団体と学校の名前を登録する。設計判断 207） */
  acquaintances: "/settings/acquaintances",
  terms: "/terms",
  privacy: "/privacy",
  about: "/about",
  contact: "/contact",
  /** 安全への取り組み（子どもの安全の基準、詐欺の注意、会うときの注意） */
  safety: "/safety",
  /** アカウントの削除（退会）の方法と、消すデータ・残すデータ */
  accountDeletion: "/account-deletion",
  /** メールアドレスの変更が済んだとき（確認のメールのリンクから。ログインしていなくても開ける） */
  emailChanged: "/email-changed",
  commerce: "/commerce",
  pricing: "/pricing",
  /** 登録の前に、あなたのAIの話し方を試せる見本（設計判断 248） */
  trial: "/try",
  /** あなたのAIの約束（話すこと・話さないこと・止められること。設計判断 250） */
  promise: "/promise",
  admin: "/admin",
  /** 運営者の二要素認証（管理画面に入る前に通る） */
  operatorMfa: "/operator/mfa",
  unavailable: "/unavailable",
  /** 同じメールの受信箱で、すでに登録されている（前のアカウントでログインしてもらう。設計判断 185） */
  alreadyRegistered: "/already-registered",
} as const;

export type AppPath = (typeof PATHS)[keyof typeof PATHS];

/**
 * 同じメールの受信箱（「+」から後ろや Gmail の「.」だけが違うメールアドレス）の、前のアカウント（設計判断 185）。
 * registered：先にログインした、利用できるアカウントがある。unavailable：前のアカウントが利用停止。
 * DB の my_duplicate_account() が、ログインした本人の分だけ返す（前のアカウントのメールアドレスは返さない）
 */
export type DuplicateAccount = "registered" | "unavailable";

/** my_duplicate_account() の戻り値を読む（知らない値と null は、前のアカウントなし） */
export function parseDuplicateAccount(value: unknown): DuplicateAccount | null {
  return value === "registered" || value === "unavailable" ? value : null;
}

/** 同じメールの受信箱で、すでに登録されている人の画面の文言（Web とアプリで共通。設計判断 185） */
export const ALREADY_REGISTERED_TEXT = {
  title: "すでに登録されています",
  body: "お使いのメールアドレスと同じ受信箱に届くメールアドレス（「+」から後ろや、Gmail の「.」だけが違うもの）で、すでに登録されています。前のアカウントでログインしてください。",
  /** 前のアカウントでログインできないとき（画面にはお問い合わせのボタンを添える） */
  help: "ログインできない場合は、お問い合わせ（種類：登録・ログイン・退会）からご連絡ください。",
  signOut: "ログアウトして、前のアカウントでログインする",
} as const;

export type OnboardingProfile = {
  status: ProfileStatus;
  consented_at: string | null;
  terms_version: string | null;
  prefecture: string | null;
  age_verified_at: string | null;
  questionnaire_completed_at: string | null;
  /** 運営が本人確認のやり直しを頼んだ時刻（設計判断 83）。やり直しが承認されると null */
  reverification_requested_at?: string | null;
};

export type OnboardingState = {
  profile: OnboardingProfile;
  /** 最新の年齢確認の審査状態。未申請なら null */
  latestAgeVerificationStatus: ReviewStatus | null;
  /** 有効なペルソナ（あなたのAI）があるか */
  hasActivePersona: boolean;
  /**
   * いまの規約の版（Web のサーバーの TERMS_VERSION）。アプリはサーバーから読んで入れる（設計判断 175）。
   * 入れないときは、このパッケージの TERMS_VERSION を使う（Web のサーバーは同じ値）
   */
  termsVersion?: string;
  /** 同じメールの受信箱の前のアカウント（設計判断 185）。なければ null（入れなければ、ないものとして扱う） */
  duplicateAccount?: DuplicateAccount | null;
  /**
   * ログインしたアカウントにメールアドレスがあるか（Supabase の Auth の user.email。設計判断 211）。
   * LINE・X などでメールアドレスを受け取れなかった人は false。入れなければ、あるものとして扱う
   */
  hasEmail?: boolean;
};

/** 利用できない状態（利用停止・退会済み） */
export function isBlockedStatus(status: ProfileStatus): boolean {
  return status === "banned" || status === "deleted";
}

/**
 * 同じメールの受信箱の前のアカウントがあるときに出す画面（なければ null）。
 * 前のアカウントが利用停止なら、利用停止の人と同じ「ご利用いただけません」（設計判断 185）
 */
function duplicateAccountPath(state: OnboardingState): AppPath | null {
  switch (state.duplicateAccount ?? null) {
    case "registered":
      return PATHS.alreadyRegistered;
    case "unavailable":
      return PATHS.unavailable;
    default:
      return null;
  }
}

/** 状態に入っている、いまの規約の版（入っていなければこのパッケージの TERMS_VERSION） */
function currentTermsVersionOf(state: OnboardingState): string {
  return state.termsVersion ?? TERMS_VERSION;
}

/** 規約の版の形（改定した日。YYYY-MM-DD） */
const TERMS_VERSION_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/**
 * 同意した版が、いまの版と同じか新しいか。版は改定した日なので、文字の並びで新旧を比べられる。
 * 新しい版も「同意済み」に数えるのは、Web とアプリ（または入れ替え中の新旧の Web）で版がずれても、
 * 新しい版に同意した人に、古い版の同意を出し直さないため（設計判断 175）
 */
export function isTermsVersionCurrent(version: string | null, current: string): boolean {
  return version !== null && TERMS_VERSION_PATTERN.test(version) && version >= current;
}

/** いまの規約に同意済みか（current はいまの版。省くとこのパッケージの TERMS_VERSION） */
export function hasCurrentConsent(
  profile: OnboardingProfile,
  current: string = TERMS_VERSION,
): boolean {
  return profile.consented_at !== null && isTermsVersionCurrent(profile.terms_version, current);
}

/**
 * 規約の改定で、同意し直してもらうところか（前に同意していて、いまの版にはまだ同意していない）。
 * 同意の画面の見出しを「規約が改定されました」にする。はじめての同意（登録）では false
 */
export function isConsentRenewal(profile: OnboardingProfile, current: string = TERMS_VERSION) {
  return profile.consented_at !== null && !hasCurrentConsent(profile, current);
}

/** 提供エリア内として手続きを進められるか（居住地を登録済みで、待機リストでない） */
export function isInServiceFlow(
  profile: OnboardingProfile,
  current: string = TERMS_VERSION,
): boolean {
  return (
    hasCurrentConsent(profile, current) &&
    profile.prefecture !== null &&
    profile.status !== "waitlisted"
  );
}

/** 運営から本人確認（年齢確認）のやり直しを頼まれていて、まだ承認されていないか（設計判断 83） */
export function isReverificationRequested(profile: OnboardingProfile): boolean {
  return (profile.reverification_requested_at ?? null) !== null;
}

/**
 * 年齢確認の申請が必要か（未申請、または却下されて未承認）。
 * 本人確認のやり直しを頼まれたときは、出し直して審査を待つまで申請が必要（前の承認は数えない）
 */
export function needsAgeVerificationSubmission(state: OnboardingState): boolean {
  if (isReverificationRequested(state.profile)) {
    return state.latestAgeVerificationStatus !== "pending";
  }
  if (state.profile.age_verified_at !== null) return false;
  return (
    state.latestAgeVerificationStatus === null || state.latestAgeVerificationStatus === "rejected"
  );
}

/**
 * 利用者が次に進むべき画面を返す。
 * 順序：同意 → 居住地 →（エリア外なら待機リスト）→ 質問票 → あなたのAIの確認 → 年齢確認の申請 →
 *       （承認待ちなら年齢確認の審査状況）→ ホーム
 * 自分のAIができてから書類と自撮りを出してもらう（途中でやめにくくする。設計判断 135）。
 * 年齢確認が済むまで、異性の紹介（AIマッチング・本マッチング）とメッセージは使えないのは変わらない。
 * 先に年齢確認を出した人（入れ替える前に登録した人など）は、審査を待つ間に質問票とあなたのAIへ進める。
 * 本人確認のやり直しを頼まれた人（設計判断 83）は、ほかより先に年齢確認の画面へ。
 * 同じメールの受信箱で、すでに登録されている人（設計判断 185）は、どこへも進めない。
 * メールアドレスのない人（設計判断 211）は、メールアドレスを登録するまで同意の画面へも進めない。
 */
export function resolveNextPath(state: OnboardingState): AppPath {
  const { profile } = state;

  if (isBlockedStatus(profile.status)) return PATHS.unavailable;
  const duplicate = duplicateAccountPath(state);
  if (duplicate) return duplicate;
  if (state.hasEmail === false) return PATHS.email;
  if (!hasCurrentConsent(profile, currentTermsVersionOf(state))) return PATHS.consent;
  if (profile.prefecture === null) return PATHS.area;
  if (profile.status === "waitlisted") return PATHS.waitlist;
  if (isReverificationRequested(profile)) return PATHS.age;
  if (profile.questionnaire_completed_at === null) return PATHS.profile;
  if (!state.hasActivePersona) return PATHS.agent;
  if (profile.age_verified_at === null) return PATHS.age;
  return PATHS.home;
}

/**
 * 登録の手続きの段（Web とアプリの進み具合の表示で共通。並びは resolveNextPath の順）
 */
export const ONBOARDING_STEPS = [
  { key: "consent", label: "同意" },
  { key: "area", label: "居住地" },
  { key: "profile", label: "質問票" },
  { key: "agent", label: "あなたのAI" },
  { key: "age", label: "年齢確認" },
] as const;

export type OnboardingStepKey = (typeof ONBOARDING_STEPS)[number]["key"];

/**
 * あなたのAIの画面の「はじめる」ボタンの文言（Web とアプリで共通）。
 * 年齢確認がまだの人は、次が年齢確認（登録の最後の手続き）だと分かるようにする（設計判断 135）
 */
export const AGENT_START_TEXT = {
  start: "このAIではじめる",
  toAge: "このAIで決めて、年齢確認へ",
  toAgeNote: "次は、登録の最後の手続きの年齢確認です（書類と自撮り。運営が目視で確かめます）。",
} as const;

/**
 * あなたのAIの画面の、回答を直すボタンと同じ回答で作り直すボタン（Web とアプリで共通。設計判断 170）。
 * 「質問票を直す」「質問票の内容で作り直す」では、質問そのものを作り直すのか、AI を作り直すのかが
 * 分かりにくかったため、直すのは回答だと分かる名前にし、押すと何が変わるかを下に添える。
 * 同じ回答で作り直して変わるのは、Claude が書く設定の文章（人物像）だけ。話し方と譲れない条件は
 * 回答から決まるので変わらない（apps/worker の persona/claude.py）
 */
export const AGENT_ACTION_TEXT = {
  /** 画面の上の説明 */
  lead: "質問票の回答から、あなたの代わりにお相手と話すAIを作ります。サンプル会話を見て、あなたらしいか確かめてください。違和感があれば、回答を直すか、同じ回答のままAIを作り直せます。",
  editAnswers: "回答を直す",
  editAnswersNote: "質問票の回答を直すと、新しい回答でAIを作り直します",
  regenerate: "同じ回答でAIを作り直す",
  regenerateNote: "回答はそのままで、AIの設定の文章だけを書き直します（話し方は変わりません）",
} as const;

/**
 * あなたのAIのすぐの作り直し（初めて作るときも含む）と、サンプル会話の上限（24時間あたり。設計判断 153）。
 * どちらも Claude を呼ぶので、費用が積み上がらないようにする。数えるのは DB の決まり（private.rate_limit_rules の
 * agentGenerate・agentPreview）で、ここの数は画面の文言に使う（そろっているかは apps/web の security-checks.test.ts が
 * 確かめる）。作り直しが上限を超えても、直した質問票は夜の処理（毎晩1回）であなたのAIに反映する
 */
export const AGENT_DAILY_LIMITS = { regenerate: 3, preview: 3 } as const;

export const AGENT_LIMIT_TEXT = {
  /** あなたのAIの画面の、作り直しとサンプル会話のボタンのそば。回答を直したときの作り直しも同じ回数に数える */
  note: `AIの作り直し（回答を直したときを含む）とサンプル会話は、それぞれ1日${AGENT_DAILY_LIMITS.regenerate}回までです（24時間で数えます。サンプル会話を作れなかった分は数えません）。それより多く回答を直したときは、夜の処理（毎晩1回）であなたのAIに反映します。`,
  /** 質問票の回答を直す画面 */
  editNote: `すぐの作り直しは1日${AGENT_DAILY_LIMITS.regenerate}回までです。それより多く直したときは、夜の処理（毎晩1回）で反映します。`,
  /** 「同じ回答でAIを作り直す」が上限に当たったとき（夜の処理が作り直すのは、回答を直した人だけ） */
  regenerateLimited: `あなたのAIをすぐ作り直せるのは1日${AGENT_DAILY_LIMITS.regenerate}回までです。時間をおいてお試しください。直した回答は、夜の処理（毎晩1回）であなたのAIに反映します。`,
  /** 質問票の編集を終えたが、作り直しが上限に当たって夜に回ったとき */
  deferred: `直した内容は保存しました。あなたのAIをすぐ作り直せるのは1日${AGENT_DAILY_LIMITS.regenerate}回までなので、夜の処理（毎晩1回）で反映します。`,
  /** サンプル会話が上限に当たったとき */
  previewLimited: `サンプル会話は1日${AGENT_DAILY_LIMITS.preview}回までです。時間をおいてお試しください。`,
} as const;

/**
 * サンプル会話を作っている間の案内（Web とアプリ）。12回の発言と2回の判定で20〜30秒かかり、
 * ボタンが回るだけではどのくらい待つか分からないため（設計判断 166）
 */
export const AGENT_PREVIEW_TEXT = {
  waiting: "AIどうしが話しています。30秒ほどかかります。",
} as const;

/** 設定とその下の画面（使い始める前から開ける） */
function isSettingsPath(path: AppPath): boolean {
  return path === PATHS.settings || path === PATHS.blocks || path === PATHS.acquaintances;
}

/**
 * 画面ごとのアクセス条件（設計書「画面一覧」のアクセス条件列）。
 * 条件を満たさないときは resolveNextPath の画面へ移す。
 */
export function canAccess(path: AppPath, state: OnboardingState): boolean {
  const { profile } = state;
  if (isBlockedStatus(profile.status)) return path === PATHS.unavailable;
  // 同じメールの受信箱で、すでに登録されている人は、その案内の画面だけ（設定・退会も開かない。設計判断 185）
  const duplicate = duplicateAccountPath(state);
  if (duplicate) return path === duplicate;
  // メールアドレスのない人（設計判断 211）は、登録の画面と設定（ログアウト・退会。知り合いを避ける・ブロックの一覧も）だけ
  if (state.hasEmail === false) return path === PATHS.email || isSettingsPath(path);
  const current = currentTermsVersionOf(state);
  const inServiceFlow = isInServiceFlow(profile, current);

  switch (path) {
    case PATHS.email:
      // メールアドレスがある人は開かない（登録が済んだあとに戻る操作で開いたときは、次の画面へ）
      return false;
    case PATHS.consent:
      // いまの規約に同意済みなら開かない（戻る操作や直接開いたときに、改定の同意を出さない。設計判断 175）
      return !hasCurrentConsent(profile, current);
    case PATHS.area:
      return hasCurrentConsent(profile, current);
    case PATHS.waitlist:
      return hasCurrentConsent(profile, current) && profile.status === "waitlisted";
    case PATHS.age:
    case PATHS.profile:
      return inServiceFlow;
    case PATHS.agent:
      return inServiceFlow && profile.questionnaire_completed_at !== null;
    case PATHS.home:
    case PATHS.discover:
    case PATHS.proposals:
    case PATHS.messages:
    case PATHS.mypage:
    case PATHS.feedback:
      return (
        inServiceFlow &&
        profile.age_verified_at !== null &&
        !isReverificationRequested(profile) &&
        profile.questionnaire_completed_at !== null &&
        state.hasActivePersona
      );
    // 知り合いを避ける（設計判断 207）は、審査待ちなど使い始める前から登録できるようにする
    case PATHS.settings:
    case PATHS.blocks:
    case PATHS.acquaintances:
      return true;
    case PATHS.alreadyRegistered:
      return false;
    default:
      return true;
  }
}
