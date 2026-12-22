import type { ProposalStatus } from "./constants/labels";
import { AUTO_MATCHING_TEXT } from "./matching-limits";
import { formatJstAround, formatJstMoment, jstHour } from "./time";

/**
 * AIマッチング（お相手の紹介）の表示（Web と Expo で共通）。
 * 相手の回答は利用者に見せない（見送られたことが分からないよう、期限までは「相手の回答待ち」とする）。
 */
export type ProposalView =
  | "awaiting_you" // あなたの回答待ち
  | "awaiting_partner" // あなたは「いいね」し、相手の回答を待っている
  | "matched" // 本マッチングが成立した
  | "ended" // 本マッチングが終了した（どちらかのブロック、利用停止など）
  | "not_matched" // 期限までに本マッチングが成立しなかった
  | "declined" // あなたが見送った
  | "expired"; // 回答しないまま期限が過ぎた

export function proposalView(
  proposal: {
    status: ProposalStatus;
    expiresAt: string;
    matchId: string | null;
    /** 本マッチングの状態（終了していれば "closed"） */
    matchStatus?: "active" | "closed" | null;
    /**
     * AI どうしの数晩の会話の途中か（設計判断 197）。途中の期限は見込みなので、過ぎていても期限切れにしない
     * （DB も、会話の途中は期限切れにせず、返事を受け付ける）
     */
    talking?: boolean;
  },
  now: Date = new Date(),
): ProposalView {
  if (proposal.matchId) return proposal.matchStatus === "closed" ? "ended" : "matched";
  const expired = !proposal.talking && new Date(proposal.expiresAt).getTime() <= now.getTime();
  switch (proposal.status) {
    case "pending":
      return expired ? "expired" : "awaiting_you";
    case "accepted":
      return expired ? "not_matched" : "awaiting_partner";
    case "declined":
      return "declined";
    case "expired":
      return "expired";
  }
}

export const PROPOSAL_VIEW_LABELS: Record<ProposalView, string> = {
  awaiting_you: "新着",
  awaiting_partner: "いいね済み",
  matched: "本マッチング",
  ended: "終了",
  not_matched: "成立しませんでした",
  declined: "見送りました",
  expired: "期限切れ",
};

/**
 * 相性の目安（設計判断 90）。2人の AI の判定の点数の平均（0〜1）を、整数の％にする。値がなければ null。
 * 数晩の会話（設計判断 197）では、会話が終わってからの判定なので、閾値（0.6）より低いこともある
 * （前の流れの提案は、双方の AI が OK のときだけ作ったので、ふつうは閾値以上）
 */
export function compatibilityPercent(score: number | string | null | undefined): number | null {
  if (score === null || score === undefined || score === "") return null;
  const value = Number(score);
  if (!Number.isFinite(value)) return null;
  return Math.round(Math.min(Math.max(value, 0), 1) * 100);
}

export const COMPATIBILITY_TEXT = {
  label: (percent: number) => `相性 ${percent}%`,
  /** ％の意味（目安であること）。％の近くに小さく出す */
  note: "AIどうしの会話からの目安です",
} as const;

/**
 * AI どうしの数晩の会話の状態（設計判断 197。Web と Expo で共通）。
 *   legacy：前の流れ（1回で話し終えてから AIマッチングした会話）
 *   talking：会話の途中（最後の発言がまだ見えていない。いいねは likes_from から、見送りはいつでも）
 *   ended：会話が終わった（AIの感想と相性の目安を見せる。返事の期限は、終わってから72時間）
 */
export const TALK_STATUSES = ["legacy", "talking", "ended"] as const;
export type TalkStatus = (typeof TALK_STATUSES)[number];

/** 提案の列（見せ始めた時刻 opens_at・会話が終わる時刻 talk_ends_at）から、会話の状態を決める */
export function talkStatus(
  proposal: { opensAt: string | null; talkEndsAt: string | null },
  now: Date = new Date(),
): TalkStatus {
  if (!proposal.opensAt) return "legacy";
  if (!proposal.talkEndsAt) return "talking";
  return new Date(proposal.talkEndsAt).getTime() <= now.getTime() ? "ended" : "talking";
}

/** DB の値（list_my_proposals の talk_status）を読む。知らない値は前の流れとして扱う */
export function toTalkStatus(value: string | null | undefined): TalkStatus {
  return TALK_STATUSES.find((s) => s === value) ?? "legacy";
}

/**
 * いいねを受け付けているか（数晩の会話は likes_from から。見送りはいつでも。
 * 前の流れの提案は likes_from がなく、いつでも）
 */
export function likesOpen(likesFrom: string | null | undefined, now: Date = new Date()): boolean {
  if (!likesFrom) return true;
  return new Date(likesFrom).getTime() <= now.getTime();
}

/** AI どうしの数晩の会話の文言（Web と Expo で共通。設計判断 197） */
export const TALK_TEXT = {
  /** 会話の途中（見えている所まで何日目か）。日数が分からなければ書かない */
  progress: (day: number | null | undefined, days: number | null | undefined) =>
    day && days ? `AIどうしが話しています（${day}日目／全${days}日）` : "AIどうしが話しています",
  /** 会話の続きの届き方 */
  schedule: "会話の続きは、毎日少しずつ届きます。",
  /** いいねを受け付け始める時刻（それまでは押せない） */
  likesFrom: (likesFrom: string) => `「いいね」は${formatJstMoment(likesFrom)}からできます。`,
  /** いいねのボタンの代わりに出す短い表示 */
  likesFromShort: (likesFrom: string) => `「いいね」は${formatJstMoment(likesFrom)}から`,
  /** 会話の途中で、いいねを受け付け始めたあと */
  likesOpenDuringTalk: "会話の途中でも「いいね」できます。",
  /** 見送りはいつでもできる */
  declineAnytime: "見送るのはいつでもできます。",
  /** 会話が終わったら AIの感想が届く */
  impressionLater: "会話が終わると「AIの感想」が届きます。",
  /** 会話の途中に、いいねしたあと（お相手の返事を待つ。期限はまだ見込みなので出さない） */
  likedDuringTalk: (name: string) =>
    `${name}さんの返事を待っています。AIどうしの会話は、このあとも続きます。お互いに「いいね」したら本マッチング。メールとアプリでお知らせします。`,
  /** 会話が終わった */
  ended: "AIどうしの会話が終わりました",
  /** AIの感想（会話が終わってから。あなたの AI の判定の理由と、2人の AI の相性の目安） */
  impressionTitle: "AIの感想",
  impressionLead: "AIどうしの会話を終えて、あなたのAIが感じたことです。",
  /** 会話の日ごとの見出し */
  dayLabel: (day: number) => `${day}日目`,
  /** 会話の途中の、次の発言が届くころ（時刻が30分以内なら null。設計判断 242） */
  next: (around: string | null) =>
    around ? `次は${around}に届きます。` : "次は、まもなく届きます。",
  /** その日の発言は、すべて届いた（会話はまだ続く） */
  nextDay: (day: "今日" | "明日") => `続きは、${day}また届きます。`,
} as const;

/**
 * 会話の途中に出す、続きの届くころ（一覧のカードと、会話の最後の発言の下。設計判断 242。Web と Expo で共通）。
 * nextAt は、次の発言が見える時刻（DB の talk_next_at）。その日の分が終わっていれば null。
 * 続きは毎晩1時ごろに作り、朝から届くので、日付が変わってから朝までは「今日」、それ以外は「明日」と書く
 */
export function talkNextNote(nextAt: string | null | undefined, now: Date = new Date()): string {
  const at = nextAt ? new Date(nextAt) : null;
  if (at && Number.isFinite(at.getTime())) return TALK_TEXT.next(formatJstAround(at, now));
  return TALK_TEXT.nextDay(jstHour(now) < 4 ? "今日" : "明日");
}

/**
 * 返事の案内（一覧のカードの下や、返事のボタンの下に出す一言。設計判断 197）。
 *   いいねをまだ受け付けていない → 「いいね」は…から
 *   会話の途中で、いいねを受け付けている → 会話の途中でも「いいね」できます
 *   会話が終わった・前の流れ → 回答期限：…
 */
export function respondNote(
  proposal: { talk: TalkStatus; likesFrom: string | null | undefined; expiresAt: string },
  now: Date = new Date(),
): string {
  if (proposal.likesFrom && !likesOpen(proposal.likesFrom, now)) {
    return TALK_TEXT.likesFromShort(proposal.likesFrom);
  }
  if (proposal.talk === "talking") return TALK_TEXT.likesOpenDuringTalk;
  return `回答期限：${formatJstMoment(proposal.expiresAt)}`;
}

/**
 * お相手の一覧の分け方（設計判断 197。Web と Expo で共通）。
 *   waiting：会話が終わって（前の流れは、AIマッチングしてすぐ）、あなたの返事を待っている
 *   talking：AI どうしが話している途中（返事の前も、いいねしたあとも。会話の続きを読みに来るため）
 *   liked：会話が終わって、いいねしたお相手の返事を待っている（設計判断 244）
 *   past：それ以外（本マッチング・見送り・期限切れなど）
 */
export type ProposalSection = "waiting" | "talking" | "liked" | "past";

export function proposalSection(view: ProposalView, talk: TalkStatus): ProposalSection {
  if (talk === "talking" && (view === "awaiting_you" || view === "awaiting_partner")) {
    return "talking";
  }
  if (view === "awaiting_partner") return "liked";
  return view === "awaiting_you" ? "waiting" : "past";
}

/** お相手の一覧の文言（設計判断 197。Web と Expo で共通） */
export const PROPOSAL_LIST_TEXT = {
  lead: "AIマッチングしたお相手です。AIどうしが数日かけて話します。会話を読んで、気になったら「いいね」。お互いに「いいね」で本マッチングです。",
  sections: {
    waiting: "あなたの返事を待っています",
    talking: "AIどうしが話しています",
    liked: "お相手の返事を待っています",
    past: "これまでのお相手",
  } satisfies Record<ProposalSection, string>,
  empty: "まだAIマッチングしたお相手はいません。",
  /** お相手がまだいないときの続き（事前登録の間・毎晩の自動のAIマッチングを止めているとき） */
  emptyNext: ({ prelaunch, autoMatching }: { prelaunch: boolean; autoMatching: boolean }) =>
    prelaunch
      ? "β版の公開から、あなたのAIがお相手と話し始めます。"
      : autoMatching
        ? "毎晩、あなたのAIが新しいお相手を選んで話し始めます。"
        : AUTO_MATCHING_TEXT.homeBody,
  /** いいねを送って、お相手の返事を待っている（カードの下） */
  liked: "いいねしました。お相手の返事を待っています。",
  /** 会話が終わったあと（お相手の返事の期限も添える。設計判断 244） */
  likedUntil: (expiresAt: string) =>
    `いいねしました。お相手の返事を待っています（${formatJstMoment(expiresAt)}まで）。`,
  /** あなたの AI の判定の理由の見出し（前の流れは会話から、数晩の会話は AIの感想） */
  highlight: (talk: TalkStatus) =>
    talk === "legacy" ? "AIどうしの会話から" : TALK_TEXT.impressionTitle,
} as const;

/** ホームの見出しと、お相手を待つ間のカード（設計判断 197。Web と Expo で共通） */
export const HOME_MATCHING_TEXT = {
  /**
   * 見出し。返事を待っているお相手がいれば（会話の途中か・終わったか）、いなければ
   * 事前登録の間か・毎晩の自動のAIマッチングを使っているか
   */
  headline: ({
    awaitingYou,
    talking,
    prelaunch,
    autoMatching,
  }: {
    awaitingYou: number;
    talking: boolean;
    prelaunch: boolean;
    autoMatching: boolean;
  }) =>
    awaitingYou > 0
      ? talking
        ? "AIがお相手と話しています"
        : "AIが先に話しておきました"
      : prelaunch
        ? "事前登録ありがとうございます"
        : autoMatching
          ? "今夜もAIがお相手を選びます"
          : "さがすで、お相手を選べます",
  /** 返事を待っているお相手の見出しの下 */
  sectionLead:
    "AIどうしが数日かけて話します。会話を読んで、気になったら「いいね」。お互いに「いいね」で本マッチングです。",
  /** お相手を待つ間（毎晩の自動のAIマッチングを使っている人） */
  waitingTitle: "あなたのAIが、毎晩新しいお相手を選んで話し始めます",
  waitingBody: "AIマッチングしたら、お知らせします。AIどうしの会話は、数日かけて少しずつ届きます。",
} as const;

/** ホームの「いいねして、お相手の返事を待っている」欄（設計判断 244。Web と Expo で共通） */
export const HOME_LIKED_TEXT = {
  title: "お相手の返事を待っています",
  lead: "お相手も「いいね」すると本マッチングです。成立したら、お知らせします。",
  /** アプリのホームの数の欄 */
  label: "返事待ち",
  note: "いいねして、お相手の返事を待っている人",
  /** Web のホームの1行（会話の途中か、終わって期限を待っているか） */
  row: (talk: TalkStatus, expiresAt: string) =>
    talk === "talking"
      ? "AIどうしの会話は、まだ続いています"
      : `お相手の返事の期限：${formatJstMoment(expiresAt)}`,
} as const;

/** お相手のカードの下の一言（いいねしたあとは返事待ち、それ以外は返事の案内） */
export function proposalNote(
  proposal: {
    view: ProposalView;
    talk: TalkStatus;
    likesFrom: string | null | undefined;
    expiresAt: string;
  },
  now: Date = new Date(),
): string {
  if (proposal.view === "awaiting_partner") {
    return proposal.talk === "talking"
      ? PROPOSAL_LIST_TEXT.liked
      : PROPOSAL_LIST_TEXT.likedUntil(proposal.expiresAt);
  }
  return respondNote(proposal, now);
}

/**
 * 会話の発言を日ごとにまとめる（何日目の順。日の中は発言の順のまま）。
 * 前の流れの会話は、すべて1日目
 */
export function groupMessagesByDay<T extends { turn: number; day?: number | null }>(
  messages: readonly T[],
): { day: number; messages: T[] }[] {
  const groups = new Map<number, T[]>();
  for (const m of [...messages].sort((a, b) => a.turn - b.turn)) {
    const day = m.day ?? 1;
    groups.set(day, [...(groups.get(day) ?? []), m]);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => a - b)
    .map(([day, items]) => ({ day, messages: items }));
}
