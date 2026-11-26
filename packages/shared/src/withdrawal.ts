/**
 * 退会の手前の1画面（設計判断 125。Notion #98。Web・アプリで共通）。
 * 設定の「退会の手続きへ」を押したあと、「お相手探しをお休みする」「有料会員だけやめる」「退会する」を
 * 同じ大きさ・同じ扱いで並べて選んでもらう。引き止めはこの1回だけで、「退会する」を選ぶといつもの退会の確認へ進む。
 * お休みも有料会員だけやめるも使えない人には、この画面を出さずに退会の確認へそのまま進む（手順を増やさない）。
 * どれが選ばれたかは、退会の理由と同じく利用者と結び付けずに数える（withdrawal_choices）
 */

/** 選択肢（並べる順。DB の withdrawal_choices.choice と同じ値） */
export const WITHDRAWAL_CHOICES = ["pause", "end_membership", "withdraw"] as const;
export type WithdrawalChoice = (typeof WITHDRAWAL_CHOICES)[number];

/** 有料会員の申し込みの手段（subscriptions.provider。Web の Stripe か、アプリの Google Play か。設計判断 106） */
export type MembershipProvider = "stripe" | "google_play";

/** 有料会員の状態（本人が読める subscriptions の行の一部）。行がなければ null */
export type MembershipRow = {
  provider: string;
  status: string;
  cancel_at_period_end: boolean | null;
} | null;

/** 有料会員として続いている状態（DB の can_message・messaging_access と同じ） */
const ONGOING_STATUSES: readonly string[] = ["active", "trialing", "past_due"];

/**
 * 「有料会員だけやめる」を出せるか：有料会員が続いていて、まだ解約（自動更新の停止）をしていないとき、
 * その申し込みの手段を返す。出さないときは null（有料会員でない人・解約の予約が済んでいる人）
 */
export function cancellableMembership(row: MembershipRow): MembershipProvider | null {
  if (!row || !ONGOING_STATUSES.includes(row.status) || row.cancel_at_period_end) return null;
  return row.provider === "google_play" ? "google_play" : "stripe";
}

/**
 * 退会の手前の画面に並べる選択肢。お休みは、お休みにできる人（利用中）だけ。お休み中の人には出さない。
 * 有料会員だけやめるは、解約できる有料会員だけ。退会するは必ず出す
 */
export function withdrawalOptions(input: {
  /** お相手探しのお休みを切り替えられるか（利用中・お休み中。設定の API と同じ条件） */
  canPause: boolean;
  /** いまお休み中か */
  paused: boolean;
  /** 解約できる有料会員の申し込みの手段（cancellableMembership の結果） */
  membership: MembershipProvider | null;
}): WithdrawalChoice[] {
  const options: WithdrawalChoice[] = [];
  if (input.canPause && !input.paused) options.push("pause");
  if (input.membership) options.push("end_membership");
  options.push("withdraw");
  return options;
}

/** 選ぶ画面を出すか（退会のほかに選べるものがあるときだけ。なければ退会の確認へそのまま進む） */
export function needsWithdrawalChoice(options: readonly WithdrawalChoice[]): boolean {
  return options.some((option) => option !== "withdraw");
}

/** 選ぶ画面の文言（3つは同じ大きさ・同じ扱いで並べる。どれかを目立たせない） */
export const WITHDRAWAL_CHOICE_TEXT = {
  title: "どうしますか？",
  lead: "退会のほかに、アカウントを残したまま選べる方法もあります。",
  options: {
    pause: {
      label: "お相手探しをお休みする",
      description:
        "アカウントは残ります。お休み中は、あなたのAIが新しいお相手と話しません。設定からいつでも戻せます。",
    },
    end_membership: {
      label: "有料会員だけやめる",
      description: "アカウントは残したまま、有料会員を解約します。",
    },
    withdraw: {
      label: "退会する",
      description:
        "プロフィールやあなたのAIを削除し、ログインできなくなります。次の画面で確認します。",
    },
  },
  /** お休みにしたあと */
  paused: "お相手探しをお休みにしました。設定の「お相手探しをお休みする」から、いつでも戻せます。",
  /** 有料会員だけやめる：申し込みの手段ごとの解約の案内 */
  membership: {
    /** Web で、Stripe で申し込んだ人（お支払い・解約の管理の画面へ移る） */
    stripe: "お支払い・解約の管理の画面へ移ります。そこで解約の手続きをしてください。",
    /**
     * アプリで、Web（Stripe）で申し込んだ人。アプリからは Web の支払いの画面を開かない（ストアの決まり。
     * 設計判断 70）ので、文で案内するだけにする
     */
    stripeInApp:
      "Web で申し込んだ有料会員は、Web のマイページの「お支払い・解約の管理」から解約できます。アカウントはそのまま残ります。",
    /** Google Play で申し込んだ人 */
    googlePlay:
      "Google Play ストアの「定期購入」の画面で、解約の手続きをしてください。アカウントはそのまま残ります。",
  },
  cancel: "やめる",
} as const;
