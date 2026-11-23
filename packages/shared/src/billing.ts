import type { Gender } from "./constants/labels";

/**
 * 料金のきまり。マッチングは二段階で、どちらも誰でも無料。
 * - AIマッチング：あなたのAIがお相手のAIと先に話し、お互いのAIが「相性がよさそう」と判定したら成立（お相手の紹介が届く）
 * - 本マッチング：AIマッチングしたお相手と、お互いに「いいね」したら成立（本人どうしのメッセージが始まる）
 * 本マッチング後のメッセージは、女性は無料（顔写真が必須）、それ以外は有料会員（月額）から。
 */
export function messagingIsFree(gender: Gender | null | undefined): boolean {
  return gender === "female";
}

/** 女性は顔写真が必須（運営が承認するまで、AIマッチングの対象にしない） */
export function photoRequired(gender: Gender | null | undefined): boolean {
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
  id: "ai_matching" | "main_matching" | "message_count" | "messaging" | "face_photo";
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
  {
    id: "face_photo",
    label: "顔写真",
    cells: { female: "必須", free: "任意", member: "任意" },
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
