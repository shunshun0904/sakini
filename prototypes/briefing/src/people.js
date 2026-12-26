import { random } from "./figure.js";

/*
 * 作り話の640人と、その絞り込み。人数は、ここで本当に数えた結果だけを画面に出す。
 * 性別は聞かないので、呼び名は、どちらにも読めるものだけにしてある。
 */

const NAMES =
  "みなと ひなた あおい しおん なぎ ゆうき そら いずみ まこと りつ つばさ かなめ ちあき ひかる みずき あきら すばる いおり れい なお けい じゅん しのぶ みつき ゆづき あさひ".split(
    " ",
  );
const JOBS =
  "編集者 設計士 看護師 司書 経理 映像制作 研究者 調理師 庭師 広報 保育士 薬剤師 物流 建築士 介護士 花屋 印刷 教員".split(
    " ",
  );

/** 好きなこと。quiet は家で、out は外で。lines は、最初の晩の話（お相手のAI → あなたのAI → お相手のAI） */
export const LOVES = {
  coffee: {
    side: "quiet",
    name: "豆から淹れるコーヒー",
    lines: [
      "休みの朝は、豆を挽くところから始まります。",
      "お話が、長くなりそうですね。",
      "三杯目までは、止まりません。",
    ],
    topic: "いちばん好きな豆の話",
  },
  books: {
    side: "quiet",
    name: "読みかけの本",
    lines: [
      "読みかけの本が、いつも五冊ほどございます。",
      "同じ本を、二度買われたことは。",
      "……三度、ございます。",
    ],
    topic: "いま読みかけの一冊",
  },
  films: {
    side: "quiet",
    name: "夜更けの映画",
    lines: [
      "夜は、部屋を暗くして映画を一本。",
      "途中で眠ってしまわれることは。",
      "結末は、だいたい私が覚えております。",
    ],
    topic: "眠らずに観られた映画",
  },
  cooking: {
    side: "quiet",
    name: "煮込み料理",
    lines: [
      "休みの日は、台所で何かを煮込んでいます。",
      "出来あがりは、いつごろに。",
      "たいてい、翌日です。",
    ],
    topic: "得意な煮込みの話",
  },
  plants: {
    side: "quiet",
    name: "窓辺の植物",
    lines: [
      "窓辺の鉢が、また一つ増えたそうです。",
      "全部で、いくつに。",
      "お尋ねしないほうが、よろしいかと。",
    ],
    topic: "いちばん古い鉢の名前",
  },
  hiking: {
    side: "out",
    name: "低い山の散歩",
    lines: [
      "休みの日は、低い山をゆっくり歩いています。",
      "お目当ては、頂上ですか。",
      "ふもとの団子だと、伺っています。",
    ],
    topic: "いちばん好きなふもとの店",
  },
  photos: {
    side: "out",
    name: "街の写真",
    lines: [
      "カメラを提げて、知らない駅で降りるそうです。",
      "よい写真は、撮れますか。",
      "猫の写真ばかり、増えております。",
    ],
    topic: "最近降りた、知らない駅",
  },
  cycling: {
    side: "out",
    name: "川沿いの自転車",
    lines: ["川沿いを、自転車でどこまでも行かれます。", "お帰りは。", "ときどき、電車です。"],
    topic: "いちばん遠くまで走った日",
  },
  eating: {
    side: "out",
    name: "行列のない名店",
    lines: [
      "まだ知られていない店を、探して歩いています。",
      "行列は、お嫌いで。",
      "並ぶくらいなら、隣の店へ。それがよく当たります。",
    ],
    topic: "誰にも教えていない店",
  },
  museums: {
    side: "out",
    name: "平日の美術館",
    lines: [
      "すいている美術館が、お好きだそうです。",
      "長くご覧になりますか。",
      "一枚の前で、三十分ほど。",
    ],
    topic: "三十分見ていられる一枚",
  },
};

const pick = (list, r) => list[Math.floor(r() * list.length)];
const among = (r, table) => {
  let x = r();
  for (const [key, share] of table) {
    x -= share;
    if (x < 0) return key;
  }
  return table[0][0];
};

export const TOTAL = 640;

export function makePeople(seed = 1201) {
  const r = random(seed);
  const by = (side) => Object.keys(LOVES).filter((k) => LOVES[k].side === side);
  return Array.from({ length: TOTAL }, (_, id) => {
    const holiday = among(r, [
      ["quiet", 0.38],
      ["out", 0.34],
      ["both", 0.28],
    ]);
    return {
      id,
      name: pick(NAMES, r),
      age: 24 + Math.floor((r() + r()) * 9.5),
      job: pick(JOBS, r),
      holiday,
      contact: among(r, [
        ["daily", 0.36],
        ["need", 0.34],
        ["any", 0.3],
      ]),
      smokes: r() < 0.2,
      marriage: r() < 0.55,
      minutes: 10 + Math.floor(r() * 16) * 5,
      quiet: pick(by("quiet"), r),
      out: pick(by("out"), r),
      // 先方が求めること：休日の過ごし方（なければ、こだわらない）
      wants: among(r, [
        ["quiet", 0.28],
        ["out", 0.24],
        ["", 0.48],
      ]),
      luck: r(),
    };
  });
}

/** 答えに合う人だけを、順に残す。どの段も、本当に数えた人数を返す */
export function narrow(people, answers) {
  const steps = [];
  let left = people;
  const keep = (key, test) => {
    left = left.filter(test);
    steps.push({ key, left });
  };
  keep("holiday", (p) =>
    answers.holiday === "both"
      ? p.holiday === "both"
      : p.holiday === answers.holiday || p.holiday === "both",
  );
  keep(
    "contact",
    (p) => answers.contact === "any" || p.contact === answers.contact || p.contact === "any",
  );
  keep(
    "must",
    (p) => ({ smoke: !p.smokes, marriage: p.marriage, near: p.minutes <= 35 })[answers.must],
  );
  keep("mutual", (p) => !p.wants || answers.holiday === "both" || p.wants === answers.holiday);
  return steps;
}

const score = (p, answers) =>
  (p.holiday === answers.holiday ? 2 : 0) +
  (p.contact === answers.contact ? 1.5 : 0) +
  (60 - p.minutes) / 60 +
  p.luck;

/** 話の合いそうな順に3人。同じ呼び名・同じ話題が並ばないようにする */
export function finalists(left, answers, skip = []) {
  const out = [];
  for (const p of [...left].sort((a, b) => score(b, answers) - score(a, answers))) {
    if (
      skip.includes(p.id) ||
      out.some((q) => q.name === p.name || loveOf(q, answers) === loveOf(p, answers))
    )
      continue;
    out.push(p);
    if (out.length === 3) break;
  }
  return out;
}

/** その人との話の種（答えに合うほうの好きなこと） */
export function loveOf(p, answers) {
  if (p.holiday === "both") {
    if (answers.holiday === "both") return p.luck < 0.5 ? p.quiet : p.out;
    return p[answers.holiday];
  }
  return p[p.holiday];
}
