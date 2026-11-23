/**
 * 利用規約・プライバシーポリシーのバージョン。改定したら値を変える。
 * profiles.terms_version と一致しない利用者には同意画面を出し直す。
 */
export const TERMS_VERSION = "2026-11-23";

/** 利用できる年齢の下限（出会い系サイト規制法により18歳未満は利用不可） */
export const MINIMUM_AGE = 18;

/**
 * 同意画面で個別に同意を取る項目。設計書「ユーザーフロー：同意」の3項目を、
 * 規約・ポリシーとは別に明示する。
 */
export const CONSENT_ITEMS = [
  {
    id: "terms",
    label: "利用規約に同意する",
    description: "サービスの利用条件です。",
  },
  {
    id: "privacy",
    label: "プライバシーポリシーに同意する",
    description: "個人情報の取り扱いと、外部送信に関する公表を含みます。",
  },
  {
    id: "ai_proxy_conversation",
    label: "「あなたのAI」が、私の代わりにお相手のAIと会話することに同意する",
    description:
      "質問票の回答から作った「あなたのAI」が、毎晩、お相手候補のAIと会話し、相性を判定します。",
  },
  {
    id: "conversation_log_sharing",
    label: "会話ログを保存し、AIマッチングしたお相手にも見せることに同意する",
    description:
      "双方のAIが「相性がよさそう」と判定したとき（AIマッチング）だけ、その会話ログを両者に表示します。判定を通らなかった会話は相手に見せません。",
  },
  {
    id: "llm_data_transfer",
    label: "プロフィールをAIの会話生成のためにLLM事業者へ送信することに同意する",
    description:
      "会話と判定の生成のため、質問票の回答から作った情報をLLM事業者のAPIへ送ります。学習に使われない契約のAPIを使います。",
  },
] as const;

export type ConsentItemId = (typeof CONSENT_ITEMS)[number]["id"];

export const CONSENT_ITEM_IDS: readonly ConsentItemId[] = CONSENT_ITEMS.map((item) => item.id);
