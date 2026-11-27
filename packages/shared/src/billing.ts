import type { Gender } from "./constants/labels";

/**
 * 料金のきまり。マッチングは二段階で、どちらも誰でも無料。
 * - AIマッチング：あなたのAIがお相手のAIと先に話し、お互いのAIが「相性がよさそう」と判定したら成立（お相手の紹介が届く）
 * - 本マッチング：AIマッチングしたお相手と、お互いに「いいね」したら成立（本人どうしのメッセージが始まる）
 * 本マッチング後のメッセージは、女性は無料、それ以外は有料会員（月額）から。写真は男女とも任意。
 */
export function messagingIsFree(gender: Gender | null | undefined): boolean {
  return gender === "female";
}

/** messaging_access() の理由（beta は、事前登録・β版の期間中で全員が無料） */
export type MessagingAccessReason = "female" | "subscribed" | "beta" | "none";

const MESSAGING_ACCESS_REASONS: readonly string[] = ["female", "subscribed", "beta", "none"];

/** messaging_access() の理由をそろえる（知らない値は none） */
export function toMessagingAccessReason(value: unknown): MessagingAccessReason {
  return typeof value === "string" && MESSAGING_ACCESS_REASONS.includes(value)
    ? (value as MessagingAccessReason)
    : "none";
}

/**
 * 有料会員の月額（円・税込み）。画面・メール・特定商取引法の表記はこの金額を出す。
 * Stripe の Price も同じ金額にする（申し込みの前に照合し、違えば申し込みを止める）。
 * 3・6・12か月のプランを途中でやめたときの返金の計算でも、割引のない1か月の料金として使う
 */
export const MEMBERSHIP_MONTHLY_YEN = 2980;

/** 金額の表示（例：「2,980円」）。React Native でも同じ結果になるよう、3桁の区切りは自前で入れる */
export function formatYen(amount: number): string {
  return `${String(Math.trunc(amount)).replace(/\B(?=(\d{3})+(?!\d))/g, ",")}円`;
}

/** 有料会員の料金の表示（「月額 2,980円（税込）」） */
export const MEMBERSHIP_PRICE_LABEL = `月額 ${formatYen(MEMBERSHIP_MONTHLY_YEN)}（税込）`;
/** 文の中のかっこに入れるときの料金（例：有料会員（月額 2,980円・税込）） */
export const MEMBERSHIP_PRICE_INLINE = `月額 ${formatYen(MEMBERSHIP_MONTHLY_YEN)}・税込`;

/**
 * 有料会員のプランの期間（か月）。月額（1か月）と、期間の分をまとめて払う3・6・12か月
 * （オーナーの判断 2026-11-27。設計判断 131）。どのプランも、解約するまで同じ期間で自動更新する
 */
export const MEMBERSHIP_PLAN_MONTHS = [1, 3, 6, 12] as const;
export type MembershipPlanMonths = (typeof MEMBERSHIP_PLAN_MONTHS)[number];

export type MembershipPlan = {
  months: MembershipPlanMonths;
  /** 1回（期間ごと）に払う額（円・税込み） */
  totalYen: number;
  /** 1か月あたりの額（円・税込み）。表示に使う */
  perMonthYen: number;
};

/**
 * プランの一覧（円・税込み）。Stripe の Price と Google Play の基本プランも同じ金額にする
 * （Stripe は申し込みの前に照合し、違えば申し込みを止める。アプリは、ストアの料金が違うプランを出さない）
 */
export const MEMBERSHIP_PLANS: readonly MembershipPlan[] = [
  { months: 1, totalYen: MEMBERSHIP_MONTHLY_YEN, perMonthYen: MEMBERSHIP_MONTHLY_YEN },
  { months: 3, totalYen: 8040, perMonthYen: 2680 },
  { months: 6, totalYen: 14280, perMonthYen: 2380 },
  { months: 12, totalYen: 23760, perMonthYen: 1980 },
];

/** 月額の料金のそばに添える、長いプランの案内（「3・6・12か月のプランは、1か月あたり 1,980円から」） */
export const MEMBERSHIP_LONG_PLANS_NOTE = `3・6・12か月のプランは、1か月あたり ${formatYen(
  Math.min(...MEMBERSHIP_PLANS.map((plan) => plan.perMonthYen)),
)}から`;

export function isMembershipPlanMonths(value: unknown): value is MembershipPlanMonths {
  return MEMBERSHIP_PLAN_MONTHS.some((months) => months === value);
}

export function membershipPlan(months: MembershipPlanMonths): MembershipPlan {
  const plan = MEMBERSHIP_PLANS.find((p) => p.months === months);
  if (!plan) throw new Error(`unknown membership plan: ${months} months`);
  return plan;
}

/** プランの名前（例：「12か月プラン」） */
export function membershipPlanName(months: MembershipPlanMonths): string {
  return `${months}か月プラン`;
}

/**
 * プランの料金の表示。月額は「月額 2,980円（税込）」、ほかは「12か月 23,760円（税込・1か月あたり 1,980円）」。
 * price：アプリで、ストアが出す料金（例：￥23,760）をそのまま出すとき
 */
export function membershipPlanPriceLabel(months: MembershipPlanMonths, price?: string): string {
  const plan = membershipPlan(months);
  const amount = price ?? formatYen(plan.totalYen);
  if (months === 1) return `月額 ${amount}（税込）`;
  return `${months}か月 ${amount}（税込・1か月あたり ${formatYen(plan.perMonthYen)}）`;
}

/**
 * Google Play の定期購入（商品は1つ）の基本プランの ID。Play Console で基本プランを作るときに、この ID にする
 * （有効にした後は変えられない。先頭は数字か英小文字で、数字・英小文字・ハイフンが使える）。
 * DB の google_play_plan_months() も同じ対応にする
 */
export const GOOGLE_PLAY_BASE_PLAN_IDS: Record<MembershipPlanMonths, string> = {
  1: "1-month",
  3: "3-months",
  6: "6-months",
  12: "12-months",
};

/** 基本プランの ID からプランの期間（知らない ID は null） */
export function membershipPlanMonthsOfBasePlan(
  basePlanId: string | null | undefined,
): MembershipPlanMonths | null {
  const found = MEMBERSHIP_PLAN_MONTHS.find((m) => GOOGLE_PLAY_BASE_PLAN_IDS[m] === basePlanId);
  return found ?? null;
}

/**
 * 3・6・12か月のプランを期間の途中でやめた（退会した）ときの事務手数料（円・税込み）。
 * 返金の額 ＝ 払った額 − 割引のない1か月の料金 × 使った月数 − この額（オーナーの判断 2026-11-27。設計判断 131）
 */
export const MEMBERSHIP_REFUND_FEE_YEN = 1000;

/** 月を足す（UTC）。月末は、その月の最後の日にそろえる（1月31日の1か月後は2月28日か29日） */
function addMonthsUtc(date: Date, months: number): Date {
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth() + months;
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return new Date(
    Date.UTC(
      year,
      month,
      Math.min(date.getUTCDate(), lastDay),
      date.getUTCHours(),
      date.getUTCMinutes(),
      date.getUTCSeconds(),
      date.getUTCMilliseconds(),
    ),
  );
}

/**
 * 使った月数。今の期間の始めから、やめた時点までを数え、1か月に満たない日は1か月と数える（プランの月数まで）。
 * やめた時点が期間の始めより前なら 0
 */
export function membershipUsedMonths(
  periodStart: Date,
  endedAt: Date,
  planMonths: MembershipPlanMonths,
): number {
  if (!(endedAt.getTime() > periodStart.getTime())) return 0;
  let used = 1;
  while (used < planMonths && addMonthsUtc(periodStart, used).getTime() < endedAt.getTime()) {
    used += 1;
  }
  return used;
}

/** 今の期間の始め（次の更新日からプランの月数をさかのぼる） */
export function membershipPeriodStart(periodEnd: Date, planMonths: MembershipPlanMonths): Date {
  return addMonthsUtc(periodEnd, -planMonths);
}

/** 返金の額（円）：払った額 − 2,980円 × 使った月数 − 事務手数料 1,000円。0円以下なら返金しない（0） */
export function membershipRefundYen(paidYen: number, usedMonths: number): number {
  const refund =
    Math.trunc(paidYen) - MEMBERSHIP_MONTHLY_YEN * usedMonths - MEMBERSHIP_REFUND_FEE_YEN;
  return refund > 0 ? refund : 0;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * 日本時間の暦の日付を、その日の UTC の0時で表す（返金の月数を、日本の暦の日付どおりに数えるため。
 * 日本時間のまま数えると、月の初めの日が UTC では前の月の終わりになり、数え方がずれる）
 */
export function japanCalendarDay(moment: Date): Date {
  const jst = new Date(moment.getTime() + 9 * 60 * 60 * 1000);
  return new Date(Date.UTC(jst.getUTCFullYear(), jst.getUTCMonth(), jst.getUTCDate()));
}

/** 返金の内訳 */
export type MembershipRefundBreakdown = {
  /** 今の期間の始め（前の更新日。暦の日付） */
  periodStart: Date;
  /** 使った月数（1か月に満たない日は1か月） */
  usedMonths: number;
  /** 使った分（割引のない1か月の料金 × 使った月数） */
  usedYen: number;
  /** 事務手数料 */
  feeYen: number;
  /** 返金の額（0円以下なら 0） */
  refundYen: number;
};

/**
 * 返金の内訳（設計判断 132・133）。運営の画面「返金の計算」と、退会の確認に出す目安で同じ数え方にする。
 * 日付は暦の日付（その日の UTC の0時。日時からは japanCalendarDay で直す）。退会した日は、その日の終わりまで
 * 使ったものとして数える。退会した日が今の期間（前の更新日から次の更新日の前日まで）の外なら null
 */
export function membershipRefundBreakdown(input: {
  planMonths: MembershipPlanMonths;
  /** 払った額（円・税込み。友だち紹介の値引きがあれば、実際に払った額） */
  paidYen: number;
  /** 次の更新日（今の期間の終わり） */
  renewsOn: Date;
  /** 退会した日 */
  withdrawnOn: Date;
}): MembershipRefundBreakdown | null {
  const periodStart = membershipPeriodStart(input.renewsOn, input.planMonths);
  const withdrawn = input.withdrawnOn.getTime();
  if (withdrawn < periodStart.getTime() || withdrawn >= input.renewsOn.getTime()) return null;
  // 退会した日の終わり（次の日の0時）までを、使ったものとして数える
  const usedMonths = membershipUsedMonths(
    periodStart,
    new Date(withdrawn + DAY_MS),
    input.planMonths,
  );
  return {
    periodStart,
    usedMonths,
    usedYen: MEMBERSHIP_MONTHLY_YEN * usedMonths,
    feeYen: MEMBERSHIP_REFUND_FEE_YEN,
    refundYen: membershipRefundYen(input.paidYen, usedMonths),
  };
}

/** 料金プランの比較の列（女性／男性・その他の無料会員／男性・その他の有料会員） */
export type PlanColumn = "female" | "free" | "member";

export const PLAN_COLUMNS: readonly { id: PlanColumn; label: string; group?: string }[] = [
  { id: "female", label: "女性" },
  { id: "free", label: "無料会員", group: "男性・その他" },
  { id: "member", label: "有料会員", group: "男性・その他" },
];

/** true は使える、false は使えない、文字列はそのまま表示する */
export type PlanCell = boolean | string;

/** 料金プランの比較の行（料金の行は Stripe の価格から作るため、ここには入れない） */
export const PLAN_ROWS: readonly {
  id: "ai_matching" | "main_matching" | "message_count" | "messaging";
  label: string;
  note?: string;
  cells: Record<PlanColumn, PlanCell>;
}[] = [
  {
    id: "ai_matching",
    label: "AIマッチング",
    note: "AIどうしの会話とお相手の紹介",
    cells: { female: true, free: true, member: true },
  },
  {
    id: "main_matching",
    label: "いいね・本マッチング",
    cells: { female: true, free: true, member: true },
  },
  {
    id: "message_count",
    label: "届いたメッセージの件数",
    cells: { female: true, free: true, member: true },
  },
  {
    id: "messaging",
    label: "メッセージを読む・送る",
    cells: { female: true, free: false, member: true },
  },
];

/**
 * 本人のプラン（料金プランのページで「あなたのプラン」を示す）。
 * β版の期間中（beta）は、正式公開の後に当てはまる列（無料会員）を示す。
 */
export function planColumnFor(reason: MessagingAccessReason): PlanColumn {
  if (reason === "female") return "female";
  return reason === "subscribed" ? "member" : "free";
}
