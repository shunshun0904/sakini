/**
 * プロフィール質問票の定義（設計書「ユーザーフロー：プロフィール質問票」）。
 *   基本属性、希望条件（譲れない条件を含む）、価値観、会話スタイルの4ステップ。
 * 回答は questionnaire_answers に設問ごと（question_id = 設問の id）に保存する。
 * profileField を持つ設問は profiles の同名の列にも保存する。
 *
 * 設問の id は Python ワーカー（ペルソナ生成・候補選定）との契約なので、変えるときは両方を直す。
 */

import { DAILY_QUESTIONS } from "./daily";

export const QUESTIONNAIRE_VERSION = 1;

export type ChoiceOption = { readonly value: string; readonly label: string };

type QuestionBase = {
  readonly id: string;
  readonly label: string;
  readonly help?: string;
  readonly required: boolean;
  /** profiles の列にも保存する設問 */
  readonly profileField?: "display_name" | "gender" | "seeking_gender";
  /** 相手探しの絞り込み（譲れない条件）に使う設問 */
  readonly hardConstraint?: boolean;
};

export type SingleChoiceQuestion = QuestionBase & {
  readonly type: "single";
  readonly options: readonly ChoiceOption[];
};

export type MultiChoiceQuestion = QuestionBase & {
  readonly type: "multi";
  readonly options: readonly ChoiceOption[];
  readonly minSelected?: number;
  readonly maxSelected?: number;
};

export type TextQuestion = QuestionBase & {
  readonly type: "text";
  readonly minLength?: number;
  readonly maxLength: number;
  readonly multiline?: boolean;
  readonly placeholder?: string;
};

export type RangeQuestion = QuestionBase & {
  readonly type: "range";
  readonly min: number;
  readonly max: number;
  readonly unit: string;
};

export type BooleanQuestion = QuestionBase & {
  readonly type: "boolean";
  readonly trueLabel: string;
  readonly falseLabel: string;
};

/** 都道府県の複数選択（選択肢は提供エリア） */
export type PrefecturesQuestion = QuestionBase & {
  readonly type: "prefectures";
};

export type Question =
  | SingleChoiceQuestion
  | MultiChoiceQuestion
  | TextQuestion
  | RangeQuestion
  | BooleanQuestion
  | PrefecturesQuestion;

export type QuestionnaireStepId = "basic" | "preferences" | "values" | "style";

export type QuestionnaireStep = {
  readonly id: QuestionnaireStepId;
  readonly title: string;
  readonly description: string;
  readonly questions: readonly Question[];
};

const GENDER_OPTIONS: readonly ChoiceOption[] = [
  { value: "female", label: "女性" },
  { value: "male", label: "男性" },
  { value: "other", label: "その他" },
];

export const QUESTIONNAIRE: readonly QuestionnaireStep[] = [
  {
    id: "basic",
    title: "基本情報",
    description:
      "あなたのことを教えてください。ニックネーム以外は、あなたのAIが話すときの材料になります。",
    questions: [
      {
        id: "display_name",
        type: "text",
        label: "ニックネーム",
        help: "AIマッチングしたお相手に表示されます。本名や連絡先は入れないでください。",
        required: true,
        minLength: 1,
        maxLength: 20,
        profileField: "display_name",
      },
      {
        id: "gender",
        type: "single",
        label: "あなたの性別",
        required: true,
        options: GENDER_OPTIONS,
        profileField: "gender",
        hardConstraint: true,
      },
      {
        id: "seeking_gender",
        type: "single",
        label: "お相手に希望する性別",
        required: true,
        options: GENDER_OPTIONS,
        profileField: "seeking_gender",
        hardConstraint: true,
      },
      {
        id: "occupation",
        type: "single",
        label: "お仕事",
        required: true,
        options: [
          { value: "employee", label: "会社員" },
          { value: "public_servant", label: "公務員" },
          { value: "executive", label: "経営者・役員" },
          { value: "self_employed", label: "自営業・フリーランス" },
          { value: "professional", label: "専門職（医療・法律・士業など）" },
          { value: "student", label: "学生" },
          { value: "other", label: "その他" },
        ],
      },
      {
        id: "marital_history",
        type: "single",
        label: "結婚歴",
        required: true,
        options: [
          { value: "never", label: "未婚" },
          { value: "divorced", label: "離婚歴あり" },
          { value: "widowed", label: "死別" },
        ],
      },
      {
        id: "has_children",
        type: "single",
        label: "お子さま",
        required: true,
        options: [
          { value: "none", label: "いない" },
          { value: "living_together", label: "いる（同居）" },
          { value: "living_apart", label: "いる（別居）" },
        ],
      },
      {
        id: "smoking",
        type: "single",
        label: "たばこ",
        required: true,
        options: [
          { value: "never", label: "吸わない" },
          { value: "sometimes", label: "ときどき吸う" },
          { value: "often", label: "吸う" },
        ],
        hardConstraint: true,
      },
      {
        id: "drinking",
        type: "single",
        label: "お酒",
        required: true,
        options: [
          { value: "never", label: "飲まない" },
          { value: "sometimes", label: "ときどき飲む" },
          { value: "often", label: "よく飲む" },
        ],
      },
      {
        id: "holidays",
        type: "single",
        label: "お休みの日",
        required: true,
        options: [
          { value: "weekends", label: "土日" },
          { value: "weekdays", label: "平日" },
          { value: "irregular", label: "不定期" },
        ],
      },
      {
        id: "interests",
        type: "multi",
        label: "趣味・好きなこと",
        help: "5つまで選べます。3つ以上あると、お相手と共通の話題が見つかりやすくなります。",
        required: true,
        minSelected: 1,
        maxSelected: 5,
        options: [
          { value: "outdoor", label: "アウトドア" },
          { value: "sports_watching", label: "スポーツ観戦" },
          { value: "fitness", label: "運動・ジム" },
          { value: "travel", label: "旅行" },
          { value: "gourmet", label: "グルメ・カフェ" },
          { value: "cooking", label: "料理" },
          { value: "movies", label: "映画・ドラマ" },
          { value: "music", label: "音楽・ライブ" },
          { value: "reading", label: "読書" },
          { value: "games", label: "ゲーム" },
          { value: "art", label: "アート・美術館" },
          { value: "photography", label: "写真" },
          { value: "anime_manga", label: "アニメ・漫画" },
          { value: "pets", label: "ペット・動物" },
          { value: "fashion", label: "ファッション" },
          { value: "alcohol", label: "お酒" },
          { value: "investing", label: "投資・資産運用" },
          { value: "volunteering", label: "ボランティア" },
        ],
      },
      {
        id: "self_intro",
        type: "text",
        label: "自己紹介",
        help: "あなたのAIが、あなたらしく話すための材料になります。100文字以上あると、あなたのことがより伝わります。連絡先や、勤務先・学校の名前は書かないでください。",
        required: true,
        minLength: 30,
        maxLength: 400,
        multiline: true,
        placeholder:
          "例：都内でデザインの仕事をしています。休日はカフェ巡りや美術館に行くことが多いです。",
      },
    ],
  },
  {
    id: "preferences",
    title: "希望条件",
    description:
      "お相手に希望することです。年齢・居住地・「譲れない」とした条件は、あなたのAIが話すお相手を選ぶときの絞り込みに使います。",
    questions: [
      {
        id: "partner_age_range",
        type: "range",
        label: "お相手の年齢",
        required: true,
        min: 18,
        max: 70,
        unit: "歳",
        hardConstraint: true,
      },
      {
        id: "partner_prefectures",
        type: "prefectures",
        label: "お相手の居住地",
        help: "ここに住んでいる人を優先して紹介します。遠くても、ほかの相性がよければ紹介します。",
        required: true,
        hardConstraint: true,
      },
      {
        id: "partner_smoking",
        type: "single",
        label: "お相手のたばこ",
        required: true,
        options: [
          { value: "non_smoker_only", label: "吸わない人がいい（譲れない）" },
          { value: "prefer_non_smoker", label: "吸わない人がいいが、こだわらない" },
          { value: "any", label: "気にしない" },
        ],
        hardConstraint: true,
      },
      {
        id: "wants_children",
        type: "single",
        label: "将来、子どもは欲しいですか",
        required: true,
        options: [
          { value: "yes", label: "欲しい" },
          { value: "no", label: "欲しくない" },
          { value: "undecided", label: "わからない・相手と相談したい" },
        ],
        hardConstraint: true,
      },
      {
        id: "children_dealbreaker",
        type: "boolean",
        label: "子どもについての考えが違う相手とは合わないと思いますか",
        required: true,
        trueLabel: "合わない（譲れない）",
        falseLabel: "相手次第",
        hardConstraint: true,
      },
      {
        id: "marriage_intent",
        type: "single",
        label: "結婚についての考え",
        required: true,
        options: [
          { value: "asap", label: "すぐにでも結婚したい" },
          { value: "within_3_years", label: "2〜3年以内に結婚したい" },
          { value: "if_right_person", label: "いい人がいれば結婚したい" },
          { value: "undecided", label: "まだわからない" },
        ],
      },
      {
        id: "dealbreakers_note",
        type: "text",
        label: "その他、譲れない条件",
        help: "AIが相性を判定するときに重視します（会話相手の絞り込みには使いません）。",
        required: false,
        maxLength: 200,
        multiline: true,
      },
    ],
  },
  {
    id: "values",
    title: "価値観",
    description:
      "暮らし方や人との関わり方についての考えです。AIが相性を判定するときの材料になります。",
    questions: [
      {
        id: "life_priorities",
        type: "multi",
        label: "人生で大切にしていること",
        help: "3つまで選べます。",
        required: true,
        minSelected: 1,
        maxSelected: 3,
        options: [
          { value: "family", label: "家族" },
          { value: "work", label: "仕事" },
          { value: "hobbies", label: "趣味" },
          { value: "friends", label: "友人" },
          { value: "health", label: "健康" },
          { value: "money", label: "お金" },
          { value: "growth", label: "学び・成長" },
          { value: "community", label: "地域・社会" },
        ],
      },
      {
        id: "money_style",
        type: "single",
        label: "お金の使い方",
        required: true,
        options: [
          { value: "saver", label: "貯金をしっかりしたい" },
          { value: "balanced", label: "バランスよく" },
          { value: "spender", label: "使うときは使う" },
        ],
      },
      {
        id: "weekend_style",
        type: "single",
        label: "休日の過ごし方",
        required: true,
        options: [
          { value: "outdoor", label: "外に出かけたい" },
          { value: "indoor", label: "家でゆっくりしたい" },
          { value: "both", label: "その日の気分で" },
        ],
      },
      {
        id: "contact_frequency",
        type: "single",
        label: "お付き合いしている人との連絡",
        required: true,
        options: [
          { value: "daily", label: "毎日やりとりしたい" },
          { value: "few_days", label: "2〜3日に1回くらい" },
          { value: "as_needed", label: "用事があるときに" },
        ],
      },
      {
        id: "housework",
        type: "single",
        label: "家事の分担",
        required: true,
        options: [
          { value: "equal", label: "半分ずつ分担したい" },
          { value: "by_strength", label: "得意な方がやればいい" },
          { value: "discuss", label: "話し合って決めたい" },
        ],
      },
      {
        id: "relationship_pace",
        type: "single",
        label: "仲良くなるペース",
        required: true,
        options: [
          { value: "slow", label: "ゆっくり" },
          { value: "normal", label: "ふつう" },
          { value: "fast", label: "早め" },
        ],
      },
      {
        id: "values_note",
        type: "text",
        label: "大切にしている考えや、こだわり",
        help: "答えると、あなたのAIがあなたの価値観をふまえて話せるようになります。",
        required: false,
        maxLength: 300,
        multiline: true,
      },
    ],
  },
  {
    id: "style",
    title: "会話スタイル",
    description:
      "あなたのAIの話し方を決めます。普段のメッセージの書き方に近いものを選んでください。",
    questions: [
      {
        id: "tone",
        type: "single",
        label: "口調",
        required: true,
        options: [
          { value: "polite", label: "丁寧語" },
          { value: "casual", label: "くだけた口調" },
          { value: "adaptive", label: "相手に合わせる" },
        ],
      },
      {
        id: "message_length",
        type: "single",
        label: "メッセージの長さ",
        required: true,
        options: [
          { value: "short", label: "短め" },
          { value: "medium", label: "ふつう" },
          { value: "long", label: "長め" },
        ],
      },
      {
        id: "emoji",
        type: "single",
        label: "絵文字",
        required: true,
        options: [
          { value: "none", label: "使わない" },
          { value: "sometimes", label: "ときどき使う" },
          { value: "often", label: "よく使う" },
        ],
      },
      {
        id: "humor",
        type: "single",
        label: "冗談やユーモア",
        required: true,
        options: [
          { value: "low", label: "控えめ" },
          { value: "medium", label: "ほどほど" },
          { value: "high", label: "冗談が好き" },
        ],
      },
      {
        // 厳密さとノリの段階（任意。選ばないときは STRICTNESS_DEFAULT。オーナーの判断 2026-12-13。設計判断 226・230）。
        // 値はワーカーの STRICTNESS_LEVELS（engine/prompts.py）と合わせる。説明は、指示の中身のとおりのことだけ書く
        id: "strictness",
        type: "single",
        label: "あなたのAIの答え方",
        help: "質問票に書いていないことを、お相手のAIに聞かれたときの答え方です。きっちり：「本人に聞いてみます」と答えます。ふつう：好みや気持ちは、あなたの答えから推して「たぶん〜」と答えます。ノリ重視：推して、楽しく話をふくらませます。どれを選んでも、経歴・住まい・家族などの事実は作りません。選ばないときは「ふつう」です。",
        required: false,
        options: [
          { value: "strict", label: "きっちり" },
          { value: "balanced", label: "ふつう" },
          { value: "playful", label: "ノリ重視" },
        ],
      },
      {
        id: "favorite_topics",
        type: "multi",
        label: "話したい話題",
        help: "5つまで選べます。選ぶと、あなたのAIがお相手との会話で取り上げます。",
        required: false,
        maxSelected: 5,
        options: [
          { value: "work", label: "仕事" },
          { value: "hobbies", label: "趣味" },
          { value: "food", label: "食べ物" },
          { value: "travel", label: "旅行" },
          { value: "future", label: "将来のこと" },
          { value: "family", label: "家族" },
          { value: "entertainment", label: "エンタメ" },
          { value: "daily_life", label: "日々の出来事" },
        ],
      },
      {
        id: "avoid_topics",
        type: "text",
        label: "話したくない話題",
        required: false,
        maxLength: 200,
        multiline: true,
      },
    ],
  },
];

export const ALL_QUESTIONS: readonly Question[] = QUESTIONNAIRE.flatMap((step) => step.questions);

const QUESTION_BY_ID: ReadonlyMap<string, Question> = new Map(
  [...ALL_QUESTIONS, ...DAILY_QUESTIONS].map((q) => [q.id, q]),
);

/** 設問を id で探す（質問票の設問と、日替わりの1問） */
export function findQuestion(id: string): Question | undefined {
  return QUESTION_BY_ID.get(id);
}

export function findStep(id: string): QuestionnaireStep | undefined {
  return QUESTIONNAIRE.find((step) => step.id === id);
}

/** 選択肢の値から表示ラベルを引く */
export function optionLabel(question: Question, value: string): string {
  if (question.type === "single" || question.type === "multi") {
    return question.options.find((o) => o.value === value)?.label ?? value;
  }
  return value;
}
