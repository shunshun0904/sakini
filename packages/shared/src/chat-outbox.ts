import type { ChatMessage } from "./messages";

/**
 * 送るメッセージの列（設計判断 253。Web とアプリで共通）。
 * 送ったらすぐ吹き出しを出し、裏で1通ずつ順に送る。送れなければその吹き出しに理由を出し、送り直すか取り消せる。
 * id は送る側で決める。返事だけが途切れて送り直しても、同じ id なので二重に届かない
 */
export type OutgoingMessage = {
  id: string;
  body: string;
  /** 押した時刻（送れるまでの仮のもの。日付の区切りに使う） */
  created_at: string;
  /** 送れなかった理由。送っている途中は null */
  error: string | null;
};

export type ChatSendError = { code?: string | null; hint?: string | null };

type InsertResult = { data: ChatMessage | null; error: ChatSendError | null };

/** 返事を待つ長さ。過ぎたら送れなかったことにする（同じ id で送り直せる） */
export const CHAT_SEND_TIMEOUT_MS = 20_000;

export type ChatOutboxOptions = {
  newId: () => string;
  /** messages に書く（RLS 付き） */
  insert: (message: { id: string; body: string }, signal: AbortSignal) => PromiseLike<InsertResult>;
  /** 自分が送った、この id のメッセージを読む（なければ null） */
  find: (id: string) => PromiseLike<{ data: ChatMessage | null }>;
  /** 列が変わった */
  onChange: (pending: OutgoingMessage[]) => void;
  onSent: (message: ChatMessage) => void;
  /** 送れなかった。吹き出しに出す文言を返す */
  onFailed: (error: ChatSendError) => string;
};

export type ChatOutbox = {
  send: (body: string) => void;
  retry: (id: string) => void;
  discard: (id: string) => void;
};

export function createChatOutbox(options: ChatOutboxOptions): ChatOutbox {
  let pending: OutgoingMessage[] = [];
  let queue: Promise<void> = Promise.resolve();

  const update = (next: OutgoingMessage[]) => {
    pending = next;
    options.onChange(next);
  };
  const setError = (id: string, error: string | null) =>
    update(pending.map((m) => (m.id === id ? { ...m, error } : m)));

  async function insert(message: OutgoingMessage): Promise<InsertResult> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), CHAT_SEND_TIMEOUT_MS);
    try {
      const { id, body } = message;
      const result = await options.insert({ id, body }, controller.signal);
      // 前に送れていた（返事だけが届かなかった）。送れたものとして扱う
      if (result.error?.code === "23505") {
        const { data } = await options.find(id);
        if (data) return { data, error: null };
      }
      return result;
    } catch {
      return { data: null, error: {} };
    } finally {
      clearTimeout(timer);
    }
  }

  function enqueue(id: string) {
    // 1通ずつ順に送る（続けて送っても、押した順に並ぶ）
    queue = queue.then(async () => {
      const message = pending.find((m) => m.id === id);
      if (!message) return;
      const { data, error } = await insert(message);
      if (data) {
        // 先に本物を足してから仮のものを消す（吹き出しが一瞬消えないように）
        options.onSent(data);
        update(pending.filter((m) => m.id !== id));
      } else {
        setError(id, options.onFailed(error ?? {}));
      }
    });
  }

  return {
    send(body) {
      const id = options.newId();
      update([...pending, { id, body, created_at: new Date().toISOString(), error: null }]);
      enqueue(id);
    },
    retry(id) {
      if (!pending.some((m) => m.id === id && m.error !== null)) return;
      setError(id, null);
      enqueue(id);
    },
    discard(id) {
      update(pending.filter((m) => m.id !== id || m.error === null));
    },
  };
}

/** 画面に並べる1通（送っている途中・送れなかったものは outgoing を持つ） */
export type ChatRow = ChatMessage & { outgoing?: OutgoingMessage };

/** 届いた分のあとに、送っている途中の分を並べる（もう届いているものは重ねない） */
export function chatRows(
  messages: ChatMessage[],
  pending: OutgoingMessage[],
  me: string,
): ChatRow[] {
  if (pending.length === 0) return messages;
  const known = new Set(messages.map((m) => m.id));
  return [
    ...messages,
    ...pending
      .filter((m) => !known.has(m.id))
      .map((m) => ({
        id: m.id,
        sender_id: me,
        body: m.body,
        created_at: m.created_at,
        hidden_at: null,
        caution: null,
        outgoing: m,
      })),
  ];
}

export const CHAT_TEXT = {
  sending: "送信中…",
  retry: "もう一度送る",
  discard: "取り消す",
  older: "前のメッセージを読む",
  olderLoading: "読み込んでいます…",
  olderFailed: "前のメッセージを読み込めませんでした。もう一度お試しください。",
  newer: "新しいメッセージ",
} as const;
