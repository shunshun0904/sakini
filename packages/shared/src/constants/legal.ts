/**
 * 利用規約・プライバシーポリシーのバージョン（改定した日。YYYY-MM-DD）。改定したら、その日の値に上げる。
 * 上げる前に、画面とメールで事前に知らせる（設計判断 255。terms-revision.ts。知らせた記録がないとテストで止まる）。
 * profiles.terms_version がこれより古い（またはない）利用者には、同意画面を出し直す（設計判断 175）。
 * Web のサーバーの値が正で、アプリは GET /api/consent で読む（アプリに組み込んだ値は、読めないときだけ使う）
 */
export const TERMS_VERSION = "2026-12-22";

/** 同意をやり直す方に、同意の画面で伝える今回の主な変更（TERMS_VERSION を上げたら書き直す） */
export const TERMS_CHANGE_SUMMARY =
  "利用規約の禁止事項に、対価を伴う交際（いわゆるパパ活・ママ活など）と、対価を伴う性行為の禁止を書き加えました。";

/** 利用できる年齢の下限（出会い系サイト規制法により18歳未満は利用不可） */
export const MINIMUM_AGE = 18;

/**
 * 広告・宣伝に添える、18歳未満は利用できないことの表示（出会い系サイト規制法 第10条「利用の禁止の明示等」）。
 * 招待やシェアの文と画像、お知らせのメールの件名（メールの広告は件名に書く）に使う。docs/filings.md
 */
export const MINOR_PROHIBITED_NOTICE = `${MINIMUM_AGE}歳未満の方はご利用いただけません`;

/**
 * 同意画面で個別に同意を取る項目。設計書「ユーザーフロー：同意」の3項目のうち、AIの代理会話と会話ログは
 * 規約・ポリシーとは別に明示する。LLM事業者（米国）への送信は、個人情報保護法 第28条の外国にある第三者への
 * 提供で、本人の同意を取る方法は変えずに、プライバシーポリシーの項目にまとめる。送信を含むことを項目の名前に
 * 書き、同意の前に知らせる国・制度・事業者の措置（施行規則 第17条）はポリシーの3に書く（設計判断 168）。
 * message_review は通信の秘密に当たるメッセージの確認への同意（設計判断 77）。総務省の整理では、
 * 有効な同意は個別に、明示的に（初期状態では同意しない）取る。チェックは利用者が自分で付ける。
 * AIとの会話（設計判断 190）の質問は、AI の持ち主も読むので、メッセージと同じく通信の秘密として扱い、
 * 運営の確認を message_review に含める。米国の LLM 事業者へ質問を送ることは privacy に、あなたのAIが
 * お相手の質問に答えることは ai_proxy_conversation に書く（規約の版 2026-12-05 から）。
 * AIマッチングしてから AI どうしが数日かけて話し、会話を少しずつ両者に見せる流れ（設計判断 197）は、
 * ai_proxy_conversation と conversation_log_sharing に書く（規約の版 2026-12-06 から）。
 *
 * 画面には summary（1行）とチェックを出し、同意の文の全文（label）と説明（description）は、同じ画面の「くわしく」で
 * 開く（設計判断 256。オーナーの判断 2026-12-22）。summary は label と同じことを短く言うだけにし、意味を変えない
 */
export const CONSENT_ITEMS = [
  {
    id: "terms",
    summary: "利用規約に同意する",
    label: "利用規約に同意する",
    description: "サービスの利用条件です。",
  },
  {
    id: "privacy",
    summary: "プライバシーポリシーに同意する（米国のLLM事業者への送信を含む）",
    label: "プライバシーポリシーに同意する（米国のLLM事業者への送信を含む）",
    description:
      "個人情報の取り扱い（研究・分析への利用を含みます。設定でいつでも断れます）と、外部送信に関する公表を含みます。あなたのAIの会話と判定、AIとの会話の返事を作るため、質問票の回答から作った情報と、お相手のAIへの質問を、米国のLLM事業者のAPIへ送ります（学習に使われない契約のAPIです）。米国の個人情報の保護の制度と、事業者の取り組みは、ポリシーの「3. 外部の事業者への送信」に書いています。",
  },
  {
    id: "ai_proxy_conversation",
    summary: "「あなたのAI」が、私の代わりにお相手のAIと会話する",
    label: "「あなたのAI」が、私の代わりにお相手のAIと会話することに同意する",
    description:
      "質問票の回答から作った「あなたのAI」が、AIマッチングしたお相手のAIと数日かけて会話し、会話のあと、相性の目安を含む感想をまとめます。AIマッチングするお相手には、毎晩自動で選ぶ人（設定で止められます）と、あなたが「さがす」で選んだ人、あなたを選んだ人が入ります。AIマッチングしたお相手が、あなたのAIに質問し、あなたのAIが答えることもあります（AIとの会話。設定で止められます）。",
  },
  {
    id: "conversation_log_sharing",
    summary: "AIどうしの会話を保存し、お相手にも見せる",
    label: "会話ログを保存し、AIマッチングしたお相手にも見せることに同意する",
    description:
      "AIマッチングしたお相手とのAIどうしの会話ログを、会話が進むにつれて、少しずつ両者に表示します。安全の確認で止めた会話は、相手に見せません。",
  },
  {
    id: "message_review",
    summary: "通報などのとき、運営がメッセージとAIへの質問を確認する",
    label:
      "通報があったときなどに、運営が本マッチング後のメッセージと、AIとの会話の質問を確認することに同意する",
    description:
      "利用者どうしのメッセージは通信の秘密として扱います。通報を受けたときと、詐欺・勧誘・連絡先の交換などの規約違反のおそれをシステムが見つけたときに限り、運営がそのやり取りを確認し、規約違反に当たるメッセージを非表示にします。お相手のAIへの質問（AIとの会話。お相手も読めます）も同じく扱い、通報や報告を受けたときと、会話に出るべきでない内容をシステムが見つけたときに限り、運営が確認します。",
  },
] as const;

/** 同意の画面の文言（Web とアプリで共通） */
export const CONSENT_TEXT = {
  lead: "次の5つに同意すると、始められます。",
  more: "くわしく",
  submit: "同意して次へ",
} as const;

export type ConsentItemId = (typeof CONSENT_ITEMS)[number]["id"];

export const CONSENT_ITEM_IDS: readonly ConsentItemId[] = CONSENT_ITEMS.map((item) => item.id);

/** すべての項目に同意したときに送る値（同意画面で、すべてにチェックを付けたあとに使う） */
export const ALL_AGREEMENTS = Object.fromEntries(CONSENT_ITEM_IDS.map((id) => [id, true])) as {
  [K in ConsentItemId]: true;
};

/** 同意画面の始めの状態（どの項目にもチェックを付けない。同意は利用者が自分で付ける） */
export function emptyAgreements(): Record<ConsentItemId, boolean> {
  return Object.fromEntries(CONSENT_ITEM_IDS.map((id) => [id, false])) as Record<
    ConsentItemId,
    boolean
  >;
}
