import { LOVES, TOTAL, loveOf } from "./people.js";

/*
 * せりふ。口調は執事：落ち着いた敬語で短く、ときどき少しだけ気のきいた一言を添える。
 * 1行は { who, text, mood?, mark?, point? }。who は me（あなたのAI）か you（お相手のAI）。
 * mark は、その行を話し始めたときに画面の記録へ足すもの（kind・text）。point は、話しながら印をともす記録の text。
 */
const me = (text, more) => ({ who: "me", text, ...more });
const you = (text, more) => ({ who: "you", text, ...more });

export const AI_NAME = "Sakini";

export function greeting(now = new Date()) {
  const h = now.getHours();
  const hello =
    h >= 5 && h < 11 ? "おはようございます" : h >= 11 && h < 18 ? "こんにちは" : "こんばんは";
  return [
    me(`……${hello}。Sakiniです。`),
    me("あなたに代わって、お相手を探し、先に話してまいります。"),
    me("お会いになる価値があるかは、そのあとでご報告します。"),
  ];
}

/** 聞くこと。say は問いかけ、options の back は答えへのひとこと、tag は画面に残す記録 */
export const QUESTIONS = {
  worry: {
    say: [me("その前に。いま、いちばん気がかりなことは。")],
    options: [
      {
        key: "none",
        label: "出会いがない",
        back: [
          me("お忙しい方ほど、そうおっしゃいます。"),
          me("探すのは、私の仕事です。あなたは、会う日のことだけお考えください。", {
            mood: "glad",
          }),
        ],
      },
      {
        key: "talk",
        label: "話が続かない",
        back: [
          me("ご安心ください。最初の話題は、私が先に見つけてまいります。"),
          me("あなたは、続きからお話しになればよいのです。", { mood: "glad" }),
        ],
      },
      {
        key: "past",
        label: "前の恋を忘れられない",
        back: [
          me("……無理に忘れなくても、よろしいかと。", { mood: "kind" }),
          me("お心の進む速さで、参りましょう。", { mood: "kind" }),
        ],
      },
    ],
  },
  holiday: {
    say: [me("では、三つだけ伺います。お休みの日は、どうお過ごしですか。")],
    tag: "休日",
    options: [
      { key: "quiet", label: "静かに過ごす", back: [me("静かな休日。よいご趣味です。")] },
      { key: "out", label: "外へ出かける", back: [me("では、天気も見ておきましょう。")] },
      { key: "both", label: "日による", back: [me("気の向くままに。承知しました。")] },
    ],
  },
  contact: {
    say: [me("ご連絡は、どのくらいが心地よいでしょう。")],
    tag: "連絡",
    options: [
      { key: "daily", label: "毎日、少しずつ", back: [me("毎日、少しずつ。覚えました。")] },
      {
        key: "need",
        label: "用があるときに",
        back: [me("便りのないのは、よい便り。そういう方を探します。")],
      },
      {
        key: "any",
        label: "相手に合わせる",
        back: [me("お優しい。ですが、ご無理は禁物です。", { mood: "kind" })],
      },
    ],
  },
  must: {
    say: [me("最後に。これだけは譲れない、という条件を一つ。")],
    tag: "条件",
    options: [
      { key: "smoke", label: "たばこを吸わない", back: [me("煙のない方を。承知しました。")] },
      { key: "marriage", label: "結婚を考えている", back: [me("真剣な方だけに、絞りましょう。")] },
      { key: "near", label: "近くに住んでいる", back: [me("会いたい日に、会える距離で。")] },
    ],
  },
};

/** お相手探し：段ごとのせりふ。数は people.js が数えたもの */
export function searching(answers) {
  return {
    start: me("それでは、探してまいります。"),
    all: me(`灯り一つが、お一人です。${TOTAL}人、いらっしゃいます。`),
    holiday: me("まず、休日の過ごし方が合う方。"),
    contact:
      answers.contact === "any"
        ? me("ご連絡は合わせられるとのこと。ここは、絞りません。")
        : me("ご連絡の心地よさが、合う方。"),
    must: me(
      {
        smoke: "たばこを吸わない方。",
        marriage: "結婚を考えている方。",
        near: "近くにお住まいの方。",
      }[answers.must],
    ),
    mutual:
      answers.holiday === "both"
        ? me("先方の希望とも、照らし合わせました。皆さま、合っています。")
        : me("そして、先方の希望とも合う方。"),
    last: (n) => me(`${n}人から、話の合いそうな順に、三人。`),
    ask: me("どなたと、先に話してまいりましょう。"),
    leave: (name) => [me(`${name}さんですね。`), me("夜のあいだに、先方のAIと話してまいります。")],
  };
}

export const describe = (p, answers) => `${p.age}歳・${p.job}・${LOVES[loveOf(p, answers)].name}`;

const HOLIDAY = {
  quiet: "静かに過ごす休日",
  out: "外へ出かける休日",
  both: "その日の気分で決める休日",
};

/** 三晩の会話と、そこから分かったこと。答えとお相手の組み合わせで決まる */
export function nights(p, answers) {
  const love = LOVES[loveOf(p, answers)];
  const like = (label) => ({ kind: "like", text: label });
  const differ = (label, say) => ({ kind: "differ", text: label, say });
  const check = (label, say) => ({ kind: "check", text: label, say });

  const open = {
    quiet: "はじめまして。こちらは、休みの日を静かに過ごされる方です。",
    out: "はじめまして。こちらは、休みの日によく出かけられる方です。",
    both: "はじめまして。こちらは、その日の気分で過ごされる方です。",
  }[answers.holiday];
  const first = [
    me(open),
    you(love.lines[0], { mark: like(HOLIDAY[answers.holiday]) }),
    me(love.lines[1]),
    you(love.lines[2], { mood: "glad" }),
  ];

  const other =
    LOVES[
      p.holiday === "both"
        ? loveOf(p, answers) === p.quiet
          ? p.out
          : p.quiet
        : p[p.holiday === "quiet" ? "out" : "quiet"]
    ];
  const aside = {
    quiet: ["ときどきは、外へも", `ときどきは、外へも。${other.name}がお好きだそうです。`],
    out: ["雨の日は、家で", `雨の日は、家で。${other.name}がお好きだそうです。`],
    both: [`${other.name}も好き`, `${other.name}も、お好きだそうです。`],
  }[answers.holiday];
  const spare = you(`それから、${aside[1].replace("だそうです", "です")}`, {
    mark: differ(...aside),
  });
  const ask = {
    daily: "ご連絡は、毎日少しずつが心地よいそうです。",
    need: "ご連絡は、用のあるときだけが楽だそうです。",
    any: "ご連絡は、お相手に合わせるそうです。",
  }[answers.contact];
  const second = {
    "daily daily": [
      you("こちらも同じです。おやすみのひとことが、あると嬉しいと。", {
        mark: like("毎日、少しずつの連絡"),
      }),
      me("長い夜に、ならなければよいのですが。"),
      spare,
    ],
    "daily any": [
      you("合わせられます。ただ、昼間は返せない日がございます。", {
        mark: differ("昼間の返事は、遅め", "昼間のお返事は、少し遅いそうです。悪気は、ないかと。"),
      }),
      me("夜まで待てる方です。お伝えしておきます。"),
    ],
    "need need": [
      you("助かります。用のないときは、こちらも静かです。", { mark: like("用があるときの連絡") }),
      me("便りのないのは、よい便り、ということで。"),
      spare,
    ],
    "need any": [
      you("合わせられます。ときどき、写真だけ届くかもしれません。", {
        mark: differ(
          "ときどき、写真だけ届く",
          "ときどき、写真だけ届くそうです。お返事は、気の向いたときに。",
        ),
      }),
      me("写真でしたら、喜ばれるかと。"),
    ],
    "any daily": [
      you("でしたら、毎日少しずつ、でお願いできますか。", {
        mark: differ("連絡は、先方が多め", "ご連絡は、先方のほうが少し多めです。"),
      }),
      me("承知しました。お伝えしておきます。"),
    ],
    "any need": [
      you("こちらは、用のあるときだけが楽だそうです。", {
        mark: differ("連絡は、先方が少なめ", "ご連絡は、先方のほうが少なめです。"),
      }),
      me("では、ご用を作るところから。"),
    ],
    "any any": [
      you("こちらも、合わせるほうでして。", {
        mark: differ(
          "二人とも、合わせるほう",
          "お二人とも、相手に合わせる方です。最初のお誘いは、あなたから。",
        ),
      }),
      me("譲り合って、どなたも連絡しない、ということのないように。"),
      you("……気をつけます。"),
    ],
  }[`${answers.contact} ${p.contact}`];

  const must = {
    smoke: [
      me("一つだけ、譲れないことがございます。たばこは。"),
      you("吸いません。ご安心ください。", { mark: like("たばこは吸わない") }),
    ],
    marriage: [
      me("大切なことを、一つ。ご結婚は、お考えですか。"),
      you("はい。焦らず、けれど真剣に、と。", { mark: like("結婚を考えている") }),
    ],
    near: [
      me("お住まいは、遠いでしょうか。"),
      you(`電車で、${p.minutes}分ほどです。`, { mark: like(`電車で${p.minutes}分の近さ`) }),
    ],
  }[answers.must];
  const open3 =
    answers.must === "marriage"
      ? [
          me("お住まいのご希望は。"),
          you("それは、まだ決めきれていないそうです。", {
            mark: check("住む場所", "住む場所は、まだ決めきれていないそうです。"),
          }),
        ]
      : [
          me("この先のことは、どうお考えでしょう。"),
          you("それは、ご本人の口から、お聞きになるのがよいかと。", {
            mark: check("この先のこと", "この先のことは、ご本人の口から、とのことです。"),
          }),
        ];
  const third = [
    ...must,
    ...open3,
    me("同感です。三晩、ありがとうございました。"),
    you("こちらこそ。よい方に、お仕えですね。", { mood: "glad" }),
  ];
  return [first, [me(ask), ...second], third];
}

/** もう一晩：確かめ残したことを、一つだけ聞いてくる */
export function oneMoreNight(answers) {
  return answers.must === "marriage"
    ? {
        lines: [
          me("もう一晩だけ、お時間を。お住まいのことを、少しだけ。"),
          you("お仕事は続けたい。場所は、話し合って決めたい、と。", {
            mark: { kind: "like", text: "住む場所は、話し合って" },
          }),
          me("話し合える方なら、十分です。"),
        ],
        found: "住む場所は、「話し合って決めたい」と。",
      }
    : {
        lines: [
          me("もう一晩だけ、お時間を。この先のことを、少しだけ。"),
          you("急いではいない。けれど、長く続くお相手がよい、と。", {
            mark: { kind: "like", text: "長く続く相手がよい" },
          }),
          me("それだけ伺えれば、十分です。"),
        ],
        found: "この先のことは、「長く続くお相手がよい」と。",
      };
}

export function report(p, answers, marks, more) {
  if (more)
    return [
      me("もう一晩、話してまいりました。"),
      me(more, { point: marks.at(-1)?.text }),
      me("あとは、お会いになるだけかと。", { mood: "glad" }),
    ];
  const differ = marks.find((m) => m.kind === "differ");
  return [
    me("戻りました。"),
    me(
      answers.holiday === "both"
        ? `${p.name}さんも、お休みは気分で決める方です。`
        : `${p.name}さんとは、お休みの過ごし方がよく似ておいでです。`,
      { point: HOLIDAY[answers.holiday] },
    ),
    ...(differ ? [me(differ.say, { point: differ.text })] : []),
    me("お会いになる価値は、あるかと。", { mood: "glad" }),
  ];
}

export const closing = {
  send: me("かしこまりました。先方へ、伝えてまいります。"),
  yes: me("……先方も、同じお気持ちでした。", { mood: "glad" }),
  topic: (p, answers) => me(`最初の話題は、${LOVES[loveOf(p, answers)].topic}を。`),
  leave: [
    me("ここから先は、お二人の時間です。私は、下がっております。"),
    me("いってらっしゃいませ。", { mood: "glad" }),
  ],
  pass: me("承知しました。見送ったことは、先方にお伝えしません。"),
  next: me("次は、どなたと話してまいりましょう。"),
  rest: me("お呼びでしょうか。"),
};
