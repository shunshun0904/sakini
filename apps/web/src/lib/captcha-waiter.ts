/**
 * ロボットによる操作でないことの確認（Cloudflare Turnstile。設計判断 109）のトークンを、送る直前に受け取る仕組み。
 * 送るボタンは確認を待たずに押せるようにし、押したときにトークンがまだなければ、届くまで待ってから送る
 * （アプリの useCaptcha（apps/mobile/src/components/captcha.tsx）と同じ動き。設計判断 225）。
 * 画面（React）から切り離して、テストできるようにしている（使うのは components/captcha.tsx）
 */

/** 押してから確かめを待つ上限（アプリと同じ）。過ぎたら、確かめられなかったとして知らせる */
export const CAPTCHA_TIMEOUT_MS = 30_000;

/**
 * idle：待っていない（トークンはあることも、まだのこともある）。waiting：押したあと、トークンを待っている。
 * failed：確かめられなかった（読み込めない・失敗した・時間切れ）
 */
export type CaptchaWaitStatus = "idle" | "waiting" | "failed";

/** error：部品を読み込めない・確かめに失敗した。timeout：時間切れ。superseded：続けて押して、前の待ちをやめた */
export type CaptchaFailure = "error" | "timeout" | "superseded";

/** 確かめられなかった（送らずに終える） */
export class CaptchaError extends Error {
  constructor(readonly reason: CaptchaFailure) {
    super(`ロボットによる操作でないことを確かめられませんでした（${reason}）`);
    this.name = "CaptchaError";
  }
}

type Waiter = {
  resolve: (token: string) => void;
  reject: (error: CaptchaError) => void;
  timer: ReturnType<typeof setTimeout>;
};

export class CaptchaWaiter {
  private token: string | null = null;
  private failed = false;
  private waiter: Waiter | null = null;

  constructor(
    private readonly hooks: {
      /** 表示を変える */
      onStatus: (status: CaptchaWaitStatus) => void;
      /** 部品を置き直して、確かめをやり直す（新しいトークンを得る） */
      onReload: () => void;
    },
    private readonly timeoutMs: number = CAPTCHA_TIMEOUT_MS,
  ) {}

  /** 部品からトークンが届いた。null は切れた（部品が自分で取り直す） */
  receive(token: string | null): void {
    this.token = token;
    if (!token) return;
    const wasFailed = this.failed;
    this.failed = false;
    if (this.waiter) {
      // 押して待っていたら、そのまま渡す（一度だけ使えるので、手元には残さない）
      this.token = null;
      this.settle({ token });
      this.hooks.onStatus("idle");
    } else if (wasFailed) {
      // 時間切れのあとに届いたときは、失敗の知らせを消す（次に押せば、このトークンで送る）
      this.hooks.onStatus("idle");
    }
  }

  /** 部品を読み込めない・確かめに失敗した */
  error(): void {
    this.token = null;
    this.fail("error");
  }

  /**
   * 送る直前に呼ぶ。トークンがあればすぐに、なければ届くまで待って返す。
   * トークンは一度だけ使えるので、返したら手元から消す（送ったあとに reload で次のトークンを用意する）
   */
  request(): Promise<string> {
    if (this.token) {
      const token = this.token;
      this.token = null;
      return Promise.resolve(token);
    }
    // 前の待ちがあればやめる（続けて押したとき）
    this.settle({ error: new CaptchaError("superseded") });
    if (this.failed) {
      // 確かめられなかったあとに押したときは、部品を置き直してやり直す
      this.failed = false;
      this.hooks.onReload();
    }
    this.hooks.onStatus("waiting");
    return new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => this.fail("timeout"), this.timeoutMs);
      this.waiter = { resolve, reject, timer };
    });
  }

  /** 部品を置き直す（送ったあとに次のトークンを用意する・「もう一度確かめる」）。押して待っている間は待ち続ける */
  reload(): void {
    this.token = null;
    this.failed = false;
    this.hooks.onStatus(this.waiter ? "waiting" : "idle");
    this.hooks.onReload();
  }

  /** 画面を離れたら、時間切れの数えを止める */
  dispose(): void {
    if (this.waiter) clearTimeout(this.waiter.timer);
    this.waiter = null;
  }

  private fail(reason: "error" | "timeout"): void {
    this.failed = true;
    this.hooks.onStatus("failed");
    this.settle({ error: new CaptchaError(reason) });
  }

  private settle(outcome: { token: string } | { error: CaptchaError }): void {
    const waiter = this.waiter;
    if (!waiter) return;
    this.waiter = null;
    clearTimeout(waiter.timer);
    if ("error" in outcome) waiter.reject(outcome.error);
    else waiter.resolve(outcome.token);
  }
}
