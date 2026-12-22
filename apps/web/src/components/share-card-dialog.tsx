"use client";

import { useEffect, useRef, useState } from "react";
import { MINOR_PROHIBITED_NOTICE, PATHS, referralShareText } from "@sakini/shared";
import { CloseIcon } from "@/components/icons";
import { Button, buttonClass } from "@/components/ui/button";
import { api } from "@/lib/api-client";
import { publicEnv } from "@/lib/env";
import {
  BUBBLE,
  SHARE_SIZES,
  defaultSegment,
  layoutBubbles,
  maskNickname,
  myAiLabel,
  siteHost,
  wrapText,
  type Measure,
  type ShareFormat,
  type ShareMessage,
} from "@/lib/share-card";

/** 画面と同じ字体（端末の日本語の字体を使う） */
const FONT_STACK =
  '"Hiragino Sans", "Hiragino Kaku Gothic ProN", "Noto Sans JP", "Noto Sans CJK JP", "Yu Gothic UI", "Meiryo", system-ui, sans-serif';
const COLORS = {
  brand: "#0e7c76",
  brandStrong: "#0a5f5b",
  brandSoft: "#e0f2f0",
  ink: "#2c3135",
  muted: "#6a7378",
  canvas: "#f6f9f9",
  surface: "#ffffff",
  line: "#e1e9e8",
};
const PAD = 72;

const font = (size: number, weight = 400) => `${weight} ${size}px ${FONT_STACK}`;

type CardContent = {
  /** 画像の見出し・その下の一言・注記（あなたのAIのサンプル会話と、登録の前の見本で変える） */
  title: readonly string[];
  subtitle: string;
  note: string;
  format: ShareFormat;
  myLabel: string;
  counterpartName: string;
  messages: readonly ShareMessage[];
  styleLabels: readonly string[];
  inviteCode: string | null;
  host: string;
};

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** シェアする画像を描く（ブラウザの中だけで描き、会話はサーバーに送らない） */
function drawShareCard(canvas: HTMLCanvasElement, content: CardContent): void {
  const { width: W, height: H } = SHARE_SIZES[content.format];
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const measure: Measure = (text, f) => {
    ctx.font = f;
    return ctx.measureText(text).width;
  };
  const segment = defaultSegment();
  ctx.textBaseline = "top";

  // 背景：上はミント、下は白に近い色
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, COLORS.brandSoft);
  bg.addColorStop(0.5, COLORS.canvas);
  bg.addColorStop(1, COLORS.canvas);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  // ロゴと一言
  let y = content.format === "story" ? 132 : 84;
  ctx.fillStyle = COLORS.brand;
  ctx.font = font(48, 800);
  ctx.fillText("Sakini", PAD, y);
  ctx.font = font(28, 700);
  const tagline = "次世代マッチングアプリ";
  ctx.fillText(tagline, W - PAD - measure(tagline, font(28, 700)), y + 14);
  y += 104;

  // 見出し
  ctx.fillStyle = COLORS.ink;
  const titleFont = font(60, 800);
  for (const line of content.title) {
    ctx.font = titleFont;
    ctx.fillText(line, PAD, y);
    y += 84;
  }
  ctx.fillStyle = COLORS.muted;
  ctx.font = font(28, 500);
  ctx.fillText(content.subtitle, PAD, y + 4);
  y += 56;

  // 話し方の特徴
  if (content.styleLabels.length > 0) {
    let x = PAD;
    const chipFont = font(24, 700);
    for (const label of content.styleLabels) {
      const w = measure(label, chipFont) + 36;
      if (x + w > W - PAD) break;
      ctx.fillStyle = COLORS.surface;
      roundRect(ctx, x, y, w, 48, 24);
      ctx.fill();
      ctx.fillStyle = COLORS.brandStrong;
      ctx.font = chipFont;
      ctx.fillText(label, x + 18, y + 11);
      x += w + 12;
    }
    y += 72;
  }
  y += 16;

  // 下の欄（注記と招待コード）の高さを先に決め、残りに会話を並べる
  const noteFont = font(24, 500);
  // 宣伝に当たるので、18歳未満は利用できないことも書く（出会い系サイト規制法 第10条）
  const noteLines = wrapText(
    `${content.note}${MINOR_PROHIBITED_NOTICE}。`,
    W - PAD * 2,
    noteFont,
    measure,
    segment,
  );
  const inviteHeight = 156;
  const footerHeight = noteLines.length * 36 + 24 + inviteHeight;
  const footerTop = H - (content.format === "story" ? 150 : 72) - footerHeight;

  const bubbleFont = font(BUBBLE.font, 500);
  const maxBubbleWidth = W - PAD * 2 - 96;
  const bubbles = layoutBubbles({
    messages: content.messages,
    maxBubbleWidth,
    areaHeight: footerTop - 32 - y,
    font: bubbleFont,
    measure,
    segment,
  });
  for (const bubble of bubbles) {
    const mine = bubble.speaker === "a";
    const x = mine ? W - PAD - bubble.width : PAD;
    const top = y + bubble.top;
    // 話している人
    ctx.fillStyle = mine ? COLORS.brandStrong : COLORS.muted;
    ctx.font = font(24, 700);
    const label = mine ? content.myLabel : content.counterpartName;
    const labelX = mine ? W - PAD - measure(label, font(24, 700)) : PAD;
    ctx.fillText(label, labelX, top - BUBBLE.label - BUBBLE.labelGap);
    // 吹き出し
    roundRect(ctx, x, top, bubble.width, bubble.height, 34);
    ctx.fillStyle = mine ? COLORS.brand : COLORS.surface;
    ctx.fill();
    if (!mine) {
      ctx.strokeStyle = COLORS.line;
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    ctx.fillStyle = mine ? "#ffffff" : COLORS.ink;
    ctx.font = bubbleFont;
    bubble.lines.forEach((line, i) => {
      ctx.fillText(
        line,
        x + BUBBLE.paddingX,
        top + BUBBLE.paddingY + i * BUBBLE.lineHeight + (BUBBLE.lineHeight - BUBBLE.font) / 2,
      );
    });
  }

  // 注記
  let fy = footerTop;
  ctx.fillStyle = COLORS.muted;
  for (const line of noteLines) {
    ctx.font = noteFont;
    ctx.fillText(line, PAD, fy);
    fy += 36;
  }
  fy += 24;

  // 招待コードとサイト
  ctx.fillStyle = COLORS.surface;
  roundRect(ctx, PAD, fy, W - PAD * 2, inviteHeight, 36);
  ctx.fill();
  ctx.strokeStyle = COLORS.line;
  ctx.lineWidth = 2;
  ctx.stroke();
  if (content.inviteCode) {
    ctx.fillStyle = COLORS.muted;
    ctx.font = font(24, 700);
    ctx.fillText("招待コード", PAD + 40, fy + 30);
    ctx.fillStyle = COLORS.ink;
    ctx.font = font(52, 800);
    let cx = PAD + 40;
    for (const ch of content.inviteCode) {
      ctx.fillText(ch, cx, fy + 66);
      cx += measure(ch, font(52, 800)) + 10;
    }
  } else {
    ctx.fillStyle = COLORS.ink;
    ctx.font = font(32, 800);
    ctx.fillText("AIが先に話す、", PAD + 40, fy + 36);
    ctx.fillText("次世代マッチングアプリ", PAD + 40, fy + 82);
  }
  ctx.fillStyle = COLORS.brandStrong;
  ctx.font = font(28, 700);
  ctx.fillText(content.host, W - PAD - 40 - measure(content.host, font(28, 700)), fy + 64);
}

/**
 * 「あなたのAI」のサンプル会話を画像にしてシェアする（ストーリーズ向け・投稿向け）。
 * お相手は架空のテスト相手なので、ほかの利用者の情報は入らない。
 * kind="trial" は、登録の前に試せる見本（設計判断 248）の結果。ログインしていないので、招待コードは読まない
 */
export function ShareCardDialog({
  kind = "agent",
  trialName = "",
  nickname,
  counterpartName,
  messages,
  styleLabels,
  onClose,
}: {
  kind?: "agent" | "trial";
  /** 見本で出た、話し方の名前（kind="trial" のとき） */
  trialName?: string;
  nickname: string | null;
  counterpartName: string;
  messages: readonly ShareMessage[];
  styleLabels: readonly string[];
  onClose: () => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const [format, setFormat] = useState<ShareFormat>("story");
  const [showNickname, setShowNickname] = useState(Boolean(nickname));
  const [invite, setInvite] = useState<{ code: string; url: string } | null>(null);
  const [image, setImage] = useState<{ url: string; blob: Blob } | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const imageUrlRef = useRef<string | null>(null);

  // 閉じたら、作った画像の URL を片付ける
  useEffect(
    () => () => {
      if (imageUrlRef.current) URL.revokeObjectURL(imageUrlRef.current);
    },
    [],
  );

  // 招待コード（読めなくても、コードなしで画像は作る）
  useEffect(() => {
    if (kind === "trial") return;
    let alive = true;
    api.referrals
      .me()
      .then((summary) => {
        if (alive) setInvite({ code: summary.code, url: summary.url });
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [kind]);

  useEffect(() => {
    dialogRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  // 設定が変わるたびに描き直す（前の画像の URL は、新しい画像に替えてから片付ける）
  useEffect(() => {
    let cancelled = false;
    const canvas = canvasRef.current ?? document.createElement("canvas");
    canvasRef.current = canvas;
    const ready = document.fonts ? document.fonts.ready : Promise.resolve();
    void ready.then(() => {
      if (cancelled) return;
      const myLabel = myAiLabel(nickname, showNickname);
      drawShareCard(canvas, {
        format,
        myLabel,
        ...(kind === "trial"
          ? {
              title: ["わたしのAIの話し方は", trialName],
              subtitle: "登録の前に試せる、会話の見本",
              note: "※用意した文を組み合わせた見本で、実在の人との会話ではありません。",
              counterpartName,
            }
          : {
              title: [`${myLabel}が、`, "先に話してみました"],
              subtitle: `テスト相手のAI（${counterpartName}）とのサンプル会話`,
              note: "※お相手は架空のテスト相手です。AIが作ったサンプル会話で、実在の人との会話ではありません。",
              counterpartName: `${counterpartName}（テスト相手）`,
            }),
        messages: showNickname
          ? messages
          : messages.map((m) => ({ ...m, content: maskNickname(m.content, nickname) })),
        styleLabels,
        inviteCode: invite?.code ?? null,
        host: siteHost(publicEnv.siteUrl),
      });
      canvas.toBlob((blob) => {
        if (!blob || cancelled) return;
        const previous = imageUrlRef.current;
        const url = URL.createObjectURL(blob);
        imageUrlRef.current = url;
        setImage({ url, blob });
        if (previous) URL.revokeObjectURL(previous);
      }, "image/png");
    });
    return () => {
      cancelled = true;
    };
  }, [
    format,
    showNickname,
    nickname,
    counterpartName,
    messages,
    styleLabels,
    invite,
    kind,
    trialName,
  ]);

  const shareText = invite
    ? referralShareText(invite.url)
    : kind === "trial"
      ? `わたしのAIの話し方は「${trialName}」でした。AIどうしが先に話す次世代マッチングアプリ「Sakini」で、登録しないで試せます。${MINOR_PROHIBITED_NOTICE}。\n${publicEnv.siteUrl}${PATHS.trial}`
      : `AIどうしが先に話す次世代マッチングアプリ「Sakini」で、わたしのAIが話してみました。${MINOR_PROHIBITED_NOTICE}。\n${publicEnv.siteUrl}`;
  const fileName = `sakini-my-ai-${format}.png`;

  async function share() {
    setMessage(null);
    if (!image) return;
    const file = new File([image.blob], fileName, { type: "image/png" });
    if (typeof navigator.canShare === "function" && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file], text: shareText });
      } catch {
        // 共有をやめたときは何もしない
      }
      return;
    }
    setMessage(
      "この端末では画像を直接共有できません。「画像を保存」してから、SNS に載せてください。",
    );
  }

  async function copyText() {
    try {
      await navigator.clipboard.writeText(shareText);
      setMessage("共有する文をコピーしました。");
    } catch {
      setMessage("コピーできませんでした。");
    }
  }

  return (
    <div className="fixed inset-0 z-40 flex items-end bg-scrim/50" onClick={onClose}>
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="share-card-title"
        onClick={(e) => e.stopPropagation()}
        className="mx-auto max-h-[92dvh] w-full max-w-md space-y-4 overflow-y-auto rounded-t-[28px] bg-surface px-5 pb-[calc(env(safe-area-inset-bottom)+20px)] pt-5 outline-none"
      >
        <div className="flex items-center justify-between">
          <h2 id="share-card-title" className="text-lg font-bold">
            画像にしてシェア
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="閉じる"
            className="flex size-10 items-center justify-center rounded-full text-muted hover:bg-canvas"
          >
            <CloseIcon width={22} height={22} />
          </button>
        </div>

        <div role="group" aria-label="画像の形" className="grid grid-cols-2 gap-2">
          {(Object.keys(SHARE_SIZES) as ShareFormat[]).map((f) => (
            <button
              key={f}
              type="button"
              aria-pressed={format === f}
              onClick={() => setFormat(f)}
              className={`h-11 rounded-full border text-sm font-bold ${
                format === f
                  ? "border-brand bg-brand text-white"
                  : "border-line bg-surface text-ink"
              }`}
            >
              {SHARE_SIZES[f].label}
            </button>
          ))}
        </div>

        {nickname ? (
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={showNickname}
              onChange={(e) => setShowNickname(e.target.checked)}
              className="size-5 accent-[var(--color-brand)]"
            />
            ニックネーム（{nickname}）を載せる
          </label>
        ) : null}

        <div className="flex justify-center rounded-2xl bg-canvas p-3">
          {image ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={image.url}
              alt="シェアする画像のプレビュー"
              className="max-h-[52dvh] w-auto rounded-xl shadow"
            />
          ) : (
            <p className="py-16 text-sm text-muted">画像を作っています…</p>
          )}
        </div>

        <div className="grid grid-cols-2 gap-2">
          <a
            href={image?.url}
            download={fileName}
            aria-disabled={!image}
            className={buttonClass("secondary", image ? "" : "pointer-events-none opacity-50")}
          >
            画像を保存
          </a>
          <Button type="button" onClick={share} disabled={!image}>
            画像を共有
          </Button>
        </div>

        <div className="space-y-2 rounded-2xl border border-line p-3 text-sm">
          <p className="text-xs font-bold text-muted">一緒に送る文</p>
          <p className="whitespace-pre-line break-all">{shareText}</p>
          <button
            type="button"
            onClick={copyText}
            className="text-sm font-bold text-brand-strong underline"
          >
            文をコピー
          </button>
        </div>
        {message ? <p className="text-sm text-brand-strong">{message}</p> : null}
        <p className="text-xs text-muted">
          画像はこの端末の中で作り、会話の内容はサーバーに送りません。
          {kind === "trial"
            ? null
            : "お相手は架空のテスト相手なので、ほかの利用者の情報は入りません。"}
        </p>
      </div>
    </div>
  );
}
