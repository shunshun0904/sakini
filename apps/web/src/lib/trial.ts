import { findQuestion, optionLabel, personaStyleLabels } from "@sakini/shared";
import type { ShareMessage } from "@/lib/share-card";

/**
 * 登録の前に試せる見本（/try。設計判断 248）。7問に答えると、あなたのAIの話し方と短い会話の見本が出る。
 * ここにある文を、答えに合わせて組み合わせるだけで、AI（Claude）は呼ばない。答えはサーバーに送らず、残さない。
 * 選択肢の値と表示名は質問票と同じ（話し方の4問・休日・大切にしていること・趣味）。趣味と大切にしていることは、
 * 見本の文を用意したものだけを出す
 */
type Pair = readonly [polite: string, casual: string];

type InterestLines = {
  /** お相手のAIが返す一言 */
  reply: string;
  /** 好きなところ */
  like: Pair;
  /** 「長め」のときに足す一言 */
  more: Pair;
  /** 「冗談が好き」のときに足す一言 */
  joke: Pair;
};

const INTERESTS: Readonly<Record<string, InterestLines>> = {
  travel: {
    reply: "旅行、いいですね。どんなところが好きですか？",
    like: ["知らない町を歩く時間が好きです。", "知らない町を歩く時間が好きなんだ。"],
    more: [
      "計画を立てている間から、もう楽しいです。",
      "計画を立ててる間から、もう楽しいんだよね。",
    ],
    joke: ["おみやげ選びには、いつも本気を出します。", "おみやげ選びには、いつも本気を出すよ。"],
  },
  gourmet: {
    reply: "カフェやごはんがお好きなんですね。どんなふうに楽しんでいますか？",
    like: [
      "気になるお店を探すところから楽しんでいます。",
      "気になるお店を探すところから楽しんでるよ。",
    ],
    more: [
      "おいしいものは、だれかと分け合うのが好きです。",
      "おいしいものは、だれかと分け合うのが好き。",
    ],
    joke: ["甘いものは別腹、と信じています。", "甘いものは別腹って信じてる。"],
  },
  movies: {
    reply: "映画やドラマ、いいですね。どんなふうに見ることが多いですか？",
    like: ["見終わったあとに、感想を話すのが好きです。", "見終わったあとに、感想を話すのが好き。"],
    more: [
      "同じ場面でも、見る人で感じ方が違うのがおもしろいです。",
      "同じ場面でも、見る人で感じ方が違うのがおもしろいんだよね。",
    ],
    joke: ["予告編だけで泣けるほうです。", "予告編だけで泣けるほう。"],
  },
  music: {
    reply: "音楽がお好きなんですね。どんなときに聴きますか？",
    like: ["気分に合わせて、聴く曲を選ぶのが好きです。", "気分に合わせて、聴く曲を選ぶのが好き。"],
    more: ["好きな曲を教え合うのも楽しいです。", "好きな曲を教え合うのも楽しいよね。"],
    joke: ["鼻歌の選曲には自信があります。", "鼻歌の選曲には自信があるよ。"],
  },
  outdoor: {
    reply: "アウトドア、気持ちよさそうですね。どんなところが好きですか？",
    like: [
      "外の空気を吸うと、気持ちが切り替わるところが好きです。",
      "外の空気を吸うと、気持ちが切り替わるのが好き。",
    ],
    more: [
      "季節が変わるのを感じられるのも、いいところです。",
      "季節が変わるのを感じられるのも、いいんだよね。",
    ],
    joke: [
      "外で食べるおにぎりは、三割増しでおいしいです。",
      "外で食べるおにぎりは、三割増しでおいしい。",
    ],
  },
  games: {
    reply: "ゲームがお好きなんですね。どんなふうに遊びますか？",
    like: ["気の合う人と、わいわい遊ぶのが好きです。", "気の合う人と、わいわい遊ぶのが好き。"],
    more: [
      "勝ち負けより、一緒に盛り上がれるとうれしいです。",
      "勝ち負けより、一緒に盛り上がれるとうれしいな。",
    ],
    joke: [
      "「あと一回だけ」が、三回続くこともあります。",
      "「あと一回だけ」が、三回続くこともある。",
    ],
  },
  reading: {
    reply: "読書、いいですね。どんなときに読みますか？",
    like: ["静かな時間に、ゆっくり読むのが好きです。", "静かな時間に、ゆっくり読むのが好き。"],
    more: ["本屋さんをぶらぶらするのも好きです。", "本屋さんをぶらぶらするのも好きだよ。"],
    joke: [
      "読みたい本の山は、なぜか低くなりません。",
      "読みたい本の山が、なぜか低くならないんだよね。",
    ],
  },
  pets: {
    reply: "動物がお好きなんですね。どんなところに癒やされますか？",
    like: ["気ままな様子を見ていると、なごみます。", "気ままな様子を見てると、なごむんだ。"],
    more: ["動物の動画も、つい見てしまいます。", "動物の動画も、つい見ちゃう。"],
    joke: ["目が合っただけで、その日はいい日です。", "目が合っただけで、その日はいい日。"],
  },
};

const WEEKEND: Readonly<Record<string, Pair>> = {
  outdoor: ["休みの日は、外に出かけることが多いです。", "休みの日は、外に出かけることが多いよ。"],
  indoor: [
    "休みの日は、家でゆっくりすることが多いです。",
    "休みの日は、家でゆっくりすることが多いよ。",
  ],
  both: ["休みの日は、その日の気分で決めています。", "休みの日は、その日の気分で決めてるよ。"],
};

const PRIORITIES: Readonly<Record<string, Pair>> = {
  family: ["家族と過ごす時間を大切にしています。", "家族と過ごす時間を大切にしてるよ。"],
  work: [
    "仕事に、きちんと向き合うことを大切にしています。",
    "仕事に、ちゃんと向き合うことを大切にしてるよ。",
  ],
  hobbies: [
    "好きなことを楽しむ時間を大切にしています。",
    "好きなことを楽しむ時間を大切にしてるよ。",
  ],
  friends: ["友人とのつながりを大切にしています。", "友だちとのつながりを大切にしてるよ。"],
  health: ["心と体の健康を大切にしています。", "心と体の健康を大切にしてるよ。"],
  growth: [
    "新しいことを学び続けることを大切にしています。",
    "新しいことを学び続けるのを大切にしてるよ。",
  ],
};

/** 見本の7問（質問票の設問 ID と、この画面での聞き方・出す選択肢） */
export const TRIAL_QUESTIONS = [
  question("tone", "ふだんの話し方に近いのは？"),
  question("message_length", "メッセージの長さは？"),
  question("emoji", "絵文字は使いますか？"),
  question("humor", "冗談やユーモアは？"),
  question("interests", "いちばん好きなことは？", Object.keys(INTERESTS)),
  question("weekend_style", "休日の過ごし方は？"),
  question("life_priorities", "いちばん大切にしていることは？", Object.keys(PRIORITIES)),
] as const;

export type TrialQuestion = {
  id: string;
  label: string;
  options: readonly { value: string; label: string }[];
};
export type TrialAnswers = Readonly<Record<string, string>>;

function question(id: string, label: string, only?: readonly string[]): TrialQuestion {
  const source = findQuestion(id);
  if (!source || !("options" in source)) throw new Error(`見本の設問が質問票にありません：${id}`);
  const values = only ?? source.options.map((o) => o.value);
  return {
    id,
    label,
    options: values.map((value) => ({ value, label: optionLabel(source, value) })),
  };
}

export type TrialResult = {
  /** 話し方の名前（シェアしやすい短い言葉） */
  name: string;
  style: Readonly<Record<string, string>>;
  styleLabels: string[];
  /** a があなたのAI、b がお相手のAI（どちらも見本） */
  messages: ShareMessage[];
};

const TONE_NAMES: Readonly<Record<string, string>> = {
  polite: "ていねい",
  casual: "フレンドリー",
  adaptive: "相手に合わせる",
};
const HUMOR_NAMES: Readonly<Record<string, string>> = {
  low: "おだやかタイプ",
  medium: "なごやかタイプ",
  high: "ユーモアタイプ",
};

/** 答えがすべてそろっていれば、見本を作る（足りない・知らない値があれば null） */
export function trialResult(answers: TrialAnswers): TrialResult | null {
  const complete = TRIAL_QUESTIONS.every((q) => q.options.some((o) => o.value === answers[q.id]));
  if (!complete) return null;
  const { tone = "", message_length = "", emoji = "", humor = "" } = answers;
  const interest = INTERESTS[answers.interests ?? ""]!;
  const interestLabel = optionLabel(findQuestion("interests")!, answers.interests!);
  // 「相手に合わせる」は、ていねいに話すお相手に合わせて、ていねいに話す
  const say = (pair: Pair) => pair[tone === "casual" ? 1 : 0];
  const long = message_length === "long";
  const short = message_length === "short";
  const mark = (text: string, at: number) =>
    emoji === "often"
      ? `${text}${["😊", "✨", "😌"][at]}`
      : emoji === "sometimes" && at === 0
        ? `${text}😊`
        : text;
  const join = (...parts: (string | false)[]) => parts.filter(Boolean).join("");

  const messages: ShareMessage[] = [
    { speaker: "b", content: "はじめまして。休みの日は、どんなふうに過ごすことが多いですか？" },
    {
      speaker: "a",
      content: mark(
        join(
          say(WEEKEND[answers.weekend_style!]!),
          say([`好きなのは「${interestLabel}」です。`, `好きなのは「${interestLabel}」！`]),
          !short && say(["お休みの日は、何をしていますか？", "お休みの日は、何してるの？"]),
        ),
        0,
      ),
    },
    { speaker: "b", content: interest.reply },
    {
      speaker: "a",
      content: mark(
        join(
          say(interest.like),
          long && say(interest.more),
          humor === "high" && say(interest.joke),
        ),
        1,
      ),
    },
    { speaker: "b", content: "すてきですね。人生で大切にしていることも、聞いてみたいです。" },
    {
      speaker: "a",
      content: mark(
        join(
          say(PRIORITIES[answers.life_priorities!]!),
          !short && say(["そちらは、いかがですか？", "そっちは、どう？"]),
          long && say(["ゆっくり聞かせてください。", "ゆっくり聞かせてね。"]),
        ),
        2,
      ),
    },
  ];
  const style = { tone, message_length, emoji, humor };
  return {
    name: `${TONE_NAMES[tone]}・${HUMOR_NAMES[humor]}`,
    style,
    // 答え方（きっちり・ふつう・ノリ重視）は見本で聞いていないので出さない
    styleLabels: personaStyleLabels(style).slice(0, 4),
    messages,
  };
}

/** アバターの色と形を決める種（答えの組み合わせで決まる） */
export function trialSeed(answers: TrialAnswers): string {
  return TRIAL_QUESTIONS.map((q) => answers[q.id] ?? "").join("/");
}

export const TRIAL_TEXT = {
  title: "あなたのAIの話し方を試す",
  lead: `${TRIAL_QUESTIONS.length}問に答えると、あなたのAIの話し方と、短い会話の見本が出ます。登録はいりません。`,
  privacy: "答えは、この画面の中だけで使います。送信も保存もしません。",
  note: "用意した文を、答えに合わせて組み合わせた見本です。登録すると、質問票の答えとプロフィールをもとに、あなたのAIがお相手ごとに話します。",
  link: "登録しないで、話し方を試す",
} as const;
