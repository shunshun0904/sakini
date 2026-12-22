import type { ChatMessage } from "./messages";

/**
 * やり取りが止まったときの話題の案（設計判断 253。Web とアプリで共通）。
 * 用意した文から選ぶだけで、AI は使わない。住んでいる場所・勤め先・連絡先など、人が分かることを聞く文は入れない
 */
const CHAT_TOPICS = [
  "最近、ちょっといいなと思ったことはありますか？",
  "次のお休みは、どんなふうに過ごす予定ですか？",
  "最近食べておいしかったもの、教えてください！",
  "好きな季節はいつですか？",
  "最近見た映画やドラマで、おすすめはありますか？",
  "よく聴く音楽はありますか？",
  "子どもの頃、夢中だったことは何ですか？",
  "旅行に行くなら、海と山のどちらが好きですか？",
  "朝型と夜型、どちらですか？",
  "カフェでは、何を頼むことが多いですか？",
  "お休みの日は、出かける派ですか？家でゆっくりする派ですか？",
  "これからやってみたいことはありますか？",
];

const DAY_MS = 86_400_000;
const time = (message: ChatMessage) => new Date(message.created_at).getTime();

export type ChatTopicSuggestion = { title: string; ideas: string[] };

/**
 * 止まっていれば、話題の案を3つ返す（止まっていなければ null）。
 *   - お相手のメッセージで止まっている：1日たったら
 *   - 自分のメッセージで止まっている：3日たったら。日をまたいで送り続けているときは出さない（返事を急かさない）
 * now は画面を開いた時刻。やり取りが動くと案も替わるように、最後のメッセージの id から選ぶ
 */
export function chatTopicSuggestion(
  messages: ChatMessage[],
  me: string,
  now: number,
): ChatTopicSuggestion | null {
  const last = messages.at(-1);
  if (!last) return null;
  const quiet = now - time(last);
  const mine = last.sender_id === me;
  if (quiet < (mine ? 3 * DAY_MS : DAY_MS)) return null;
  if (mine) {
    const theirs = messages.findLastIndex((m) => m.sender_id !== me);
    const first = messages[theirs + 1];
    if (first && time(last) - time(first) >= DAY_MS) return null;
  }

  const used = new Set(messages.map((m) => m.body.trim()));
  const rest = CHAT_TOPICS.filter((topic) => !used.has(topic));
  if (rest.length === 0) return null;
  const seed = [...last.id].reduce((sum, c) => (sum * 31 + c.charCodeAt(0)) % 9973, 7);
  const ideas = [0, 1, 2]
    .slice(0, rest.length)
    .map((n) => rest[(seed + n) % rest.length])
    .filter((topic) => topic !== undefined);
  return {
    title: mine
      ? "少し間があいたら、軽い質問をひとつ（タップで入力欄に入ります）"
      : "返事に迷ったら、こんな話題はいかがですか（タップで入力欄に入ります）",
    ideas,
  };
}

/** 案を入力欄に入れる。書きかけの文は消さずに、その下へ足す（案を押し直したときは入れ替える） */
export function applyChatIdea(draft: string, idea: string, ideas: string[]): string {
  const written = draft.trim();
  return !written || ideas.includes(written) ? idea : `${draft.trimEnd()}\n${idea}`;
}
