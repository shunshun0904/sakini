import {
  agentAvatarDrawing,
  agentAvatarSpec,
  type AgentAvatarDrawing,
  type AvatarPaint,
  type AvatarShape,
} from "@sakini/shared";
import { useId, useMemo } from "react";
import Svg, { Circle, Defs, Ellipse, LinearGradient, Path, Stop } from "react-native-svg";

/** 飾りなので読み上げない */
const HIDDEN = {
  accessibilityElementsHidden: true,
  importantForAccessibility: "no-hide-descendants",
} as const;

/**
 * あなたのAIのアバター（Web の components/agent-avatar.tsx と同じ形。設計判断 201）。部品と形は
 * @sakini/shared の agentAvatarDrawing で決め、ここでは react-native-svg で描くだけ。
 * 本人にだけ見せる（seed は本人の利用者 ID）。飾りなので、label を渡したときだけ読み上げる
 */
export function AgentAvatar({
  seed,
  style,
  size = 96,
  compact,
  label,
}: {
  /** 色・体の形・頭の飾りを決める（本人の利用者 ID） */
  seed: string;
  /** ペルソナの style（表情を決める。まだなければ null） */
  style: Readonly<Record<string, unknown>> | null | undefined;
  size?: number;
  /** 吹き出しときらめきを省く（省略時は 64 未満で省く） */
  compact?: boolean;
  /** 読み上げる名前（渡さなければ読み上げない） */
  label?: string;
}) {
  // グラデーションの id は重ならないようにする（同じ画面に何度も出すため）
  const gradientId = `agent-avatar-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const small = compact ?? size < 64;
  const drawing = useMemo(
    () => agentAvatarDrawing(agentAvatarSpec(seed, style), { compact: small }),
    [seed, style, small],
  );
  const paint = (p: AvatarPaint | "none" | undefined) =>
    p === undefined ? undefined : p === "none" ? "none" : colorOf(drawing, p, gradientId);

  return (
    <Svg
      width={size}
      height={size}
      viewBox={`0 0 ${drawing.size} ${drawing.size}`}
      // 飾りのときは読み上げないので、テストではこの印で見つける
      testID="agent-avatar"
      {...(label
        ? { accessible: true, accessibilityRole: "image" as const, accessibilityLabel: label }
        : HIDDEN)}
    >
      <Defs>
        <LinearGradient id={gradientId} x1="15%" y1="5%" x2="85%" y2="95%">
          <Stop offset="0" stopColor={drawing.gradient.from} />
          <Stop offset="1" stopColor={drawing.gradient.to} />
        </LinearGradient>
      </Defs>
      {drawing.shapes.map((shape, i) => (
        <ShapeElement key={i} shape={shape} paint={paint} />
      ))}
    </Svg>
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
      return <Path d={shape.d} {...common} />;
    case "circle":
      return <Circle cx={shape.cx} cy={shape.cy} r={shape.r} {...common} />;
    default:
      return <Ellipse cx={shape.cx} cy={shape.cy} rx={shape.rx} ry={shape.ry} {...common} />;
  }
}
