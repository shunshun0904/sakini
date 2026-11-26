import { parseCaptchaMessage } from "@sakini/shared";
import { useCallback, useEffect, useRef, useState, type ReactElement } from "react";
import { View } from "react-native";
import { WebView, type WebViewMessageEvent } from "react-native-webview";
import { Button, Muted, Notice } from "@/components/ui";
import { CAPTCHA_ERROR_MESSAGE } from "@/lib/auth-messages";
import { captchaPageUrl, isAllowedCaptchaNavigation } from "@/lib/captcha";
import { makeStyles } from "@/theme";

/** 確かめを待つ上限。過ぎたら、確かめられなかったとして伝える */
export const CAPTCHA_TIMEOUT_MS = 30_000;

/** 確かめられなかった（読み込めない・失敗・時間切れ） */
export class CaptchaError extends Error {}

/**
 * off：使わない（設定で無効、または Web が使っていない）。idle：まだ開いていない（あとで開く画面）。
 * waiting：確かめ中。ready：トークンがある。failed：確かめられなかった
 */
export type CaptchaStatus = "off" | "idle" | "waiting" | "ready" | "failed";

type Waiter = {
  resolve: (token: string | undefined) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};

/**
 * CAPTCHA（Cloudflare Turnstile。設計判断 109）。アプリでは Turnstile が動かないため、Web の確認の画面を
 * WebView で開き、トークンを受け取る。WebView は確認の画面と Turnstile のほかへは進ませない（設計判断 70）。
 *
 * コードを送る直前に request() を呼ぶと、トークン（使わないときは undefined）が返る。
 * トークンは一度だけ使えるので、渡したら WebView を開き直して、次のトークンを用意する。
 * lazy にすると、初めて request() を呼んだときに開く（コードの送り直しのように、使わないことが多い画面）
 */
export function useCaptcha(
  enabled: boolean,
  webUrl: string,
  options: { lazy?: boolean } = {},
): {
  request: () => Promise<string | undefined>;
  view: ReactElement | null;
  status: CaptchaStatus;
} {
  const styles = useStyles();
  const [status, setStatus] = useState<CaptchaStatus>(
    enabled ? (options.lazy ? "idle" : "waiting") : "off",
  );
  const [generation, setGeneration] = useState(0);
  const tokenRef = useRef<string | null>(null);
  const waiterRef = useRef<Waiter | null>(null);

  // 画面を離れたら、待ちの時間切れの数えを止める
  useEffect(
    () => () => {
      if (waiterRef.current) clearTimeout(waiterRef.current.timer);
    },
    [],
  );

  const reload = useCallback(() => {
    tokenRef.current = null;
    setStatus("waiting");
    setGeneration((n) => n + 1);
  }, []);

  /** トークンを渡し、次のトークンを用意する */
  const takeToken = useCallback((): string | undefined => {
    const token = tokenRef.current ?? undefined;
    reload();
    return token;
  }, [reload]);

  const finishWaiting = useCallback(
    (outcome: { token: string | undefined } | { error: CaptchaError }) => {
      const waiter = waiterRef.current;
      if (!waiter) return;
      waiterRef.current = null;
      clearTimeout(waiter.timer);
      if ("error" in outcome) waiter.reject(outcome.error);
      else waiter.resolve(outcome.token);
    },
    [],
  );

  const fail = useCallback(
    (reason: string) => {
      tokenRef.current = null;
      setStatus("failed");
      finishWaiting({ error: new CaptchaError(reason) });
    },
    [finishWaiting],
  );

  const onMessage = useCallback(
    (event: WebViewMessageEvent) => {
      const message = parseCaptchaMessage(event.nativeEvent.data);
      if (!message) return;
      switch (message.type) {
        case "captcha-token":
          tokenRef.current = message.token;
          setStatus("ready");
          if (waiterRef.current) finishWaiting({ token: takeToken() });
          return;
        case "captcha-expired":
          tokenRef.current = null;
          setStatus("waiting");
          return;
        case "captcha-error":
          fail("captcha-error");
          return;
        case "captcha-disabled":
          // Web で使っていないときは、トークンなしで送る
          tokenRef.current = null;
          setStatus("off");
          finishWaiting({ token: undefined });
          return;
      }
    },
    [fail, finishWaiting, takeToken],
  );

  const request = useCallback((): Promise<string | undefined> => {
    if (status === "off") return Promise.resolve(undefined);
    if (tokenRef.current) return Promise.resolve(takeToken());
    // 前の待ちがあれば取り消す（同じボタンを続けて押したときなど）
    finishWaiting({ error: new CaptchaError("superseded") });
    if (status === "idle" || status === "failed") reload();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => fail("timeout"), CAPTCHA_TIMEOUT_MS);
      waiterRef.current = { resolve, reject, timer };
    });
  }, [status, takeToken, finishWaiting, reload, fail]);

  const view =
    status === "off" || status === "idle" ? null : (
      <View style={styles.box}>
        <WebView
          key={generation}
          source={{ uri: captchaPageUrl(webUrl) }}
          style={styles.web}
          javaScriptEnabled
          domStorageEnabled
          setSupportMultipleWindows={false}
          scrollEnabled={false}
          onShouldStartLoadWithRequest={(navigation) =>
            isAllowedCaptchaNavigation(navigation.url, webUrl)
          }
          onMessage={onMessage}
          onError={() => fail("load-error")}
          onHttpError={() => fail("http-error")}
        />
        {status === "failed" ? (
          <>
            <Notice tone="danger">{CAPTCHA_ERROR_MESSAGE}</Notice>
            <Button variant="secondary" onPress={reload}>
              もう一度確かめる
            </Button>
          </>
        ) : (
          <Muted>
            {status === "ready"
              ? "ロボットによる操作でないことを確かめました。"
              : "ロボットによる操作でないことを確かめています…"}
          </Muted>
        )}
      </View>
    );

  return { request, view, status };
}

const useStyles = makeStyles((colors) => ({
  box: { gap: 8 },
  // Turnstile の部品（300×65）が入る高さ
  web: { height: 96, backgroundColor: colors.surface },
}));
