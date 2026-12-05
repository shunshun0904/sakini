"use client";

import { useId, useMemo } from "react";
import {
  agentAvatarDrawing,
  agentAvatarSpec,
  type AgentAvatarDrawing,
  type AvatarPaint,
  type AvatarShape,
} from "@sakini/shared";

/**
 * あなたのAIのアバター（設計判断 201）。部品と形は @sakini/shared の agentAvatarDrawing で決め、ここでは SVG に描くだけ
 * （アプリの components/agent-avatar.tsx も同じ図形を描く）。
 * 本人にだけ見せる（seed は本人の利用者 ID）。飾りなので、label を渡したときだけ読み上げる
 */
export function AgentAvatar({
  seed,
  style,
  size = 96,
  compact,
  label,
  className,
}: {
  /** 色・体の形・頭の飾りを決める（本人の利用者 ID） */
  seed: string;
  /** ペルソナの style（表情を決める。まだなければ null） */
  style: Readonly<Record<string, unknown>> | null | undefined;
  size?: number;
  /** 吹き出しときらめきを省く（省略時は 64px 未満で省く） */
  compact?: boolean;
  /** 読み上げる名前（渡さなければ読み上げない） */
  label?: string;
  className?: string;
}) {
  // グラデーションの id は文書の中で重ならないようにする（同じ画面に何度も出すため）
  const gradientId = `agent-avatar-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const small = compact ?? size < 64;
  const drawing = useMemo(
    () => agentAvatarDrawing(agentAvatarSpec(seed, style), { compact: small }),
    [seed, style, small],
  );
  const paint = (p: AvatarPaint | "none" | undefined) =>
    p === undefined ? undefined : p === "none" ? "none" : colorOf(drawing, p, gradientId);

  return (
    <svg
      viewBox={`0 0 ${drawing.size} ${drawing.size}`}
      width={size}
      height={size}
      className={className}
      {...(label ? { role: "img", "aria-label": label } : { "aria-hidden": true })}
    >
      <defs>
        <linearGradient id={gradientId} x1="15%" y1="5%" x2="85%" y2="95%">
          <stop offset="0%" stopColor={drawing.gradient.from} />
          <stop offset="100%" stopColor={drawing.gradient.to} />
        </linearGradient>
      </defs>
      {drawing.shapes.map((shape, i) => (
        <ShapeElement key={i} shape={shape} paint={paint} />
      ))}
    </svg>
  );
}

function colorOf(drawing: AgentAvatarDrawing, p: AvatarPaint, gradientId: string): string {
  return p === "body" ? `url(#${gradientId})` : drawing.colors[p];
}

function ShapeElement({
  shape,
  paint,
}: {
  shape: AvatarShape;
  paint: (p: AvatarPaint | "none" | undefined) => string | undefined;
}) {
  const common = {
    fill: paint(shape.fill),
    stroke: paint(shape.stroke),
    strokeWidth: shape.strokeWidth,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    opacity: shape.opacity,
  };
  switch (shape.kind) {
    case "path":
      return <path d={shape.d} {...common} />;
    case "circle":
      return <circle cx={shape.cx} cy={shape.cy} r={shape.r} {...common} />;
    default:
      return <ellipse cx={shape.cx} cy={shape.cy} rx={shape.rx} ry={shape.ry} {...common} />;
  }
}
