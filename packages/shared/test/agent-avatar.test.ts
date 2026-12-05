import { describe, expect, it } from "vitest";
import {
  AGENT_BIRTH_TEXT,
  AVATAR_BODIES,
  AVATAR_CROWNS,
  AVATAR_PALETTES,
  agentAvatarDrawing,
  agentAvatarSpec,
  agentBirthStep,
  agentGreeting,
  avatarHash,
  type AvatarShape,
} from "../src/agent-avatar";

// 架空の利用者 ID（テスト用）
const SEED = "00000000-0000-4000-8000-000000000201";

describe("avatarHash", () => {
  it("同じ文字列なら同じ数、違えば（ほぼ）違う数になる。32ビットの正の整数", () => {
    expect(avatarHash(SEED)).toBe(avatarHash(SEED));
    expect(avatarHash(SEED)).not.toBe(avatarHash(`${SEED}x`));
    for (const text of ["", "a", SEED]) {
      const h = avatarHash(text);
      expect(Number.isInteger(h)).toBe(true);
      expect(h).toBeGreaterThanOrEqual(0);
      expect(h).toBeLessThan(2 ** 32);
    }
  });
});

describe("agentAvatarSpec（設計判断 201）", () => {
  it("色・体の形・頭の飾りは利用者ごとに固定で、話し方の回答を直しても変わらない", () => {
    const a = agentAvatarSpec(SEED, { tone: "polite", humor: "low", emoji: "none" });
    const b = agentAvatarSpec(SEED, {
      tone: "casual",
      humor: "high",
      emoji: "often",
      message_length: "long",
    });
    expect([b.palette, b.body, b.crown]).toEqual([a.palette, a.body, a.crown]);
    expect(b).not.toEqual(a);
  });

  it("同じ回答なら、作り直しても同じ見た目", () => {
    const style = {
      tone: "adaptive",
      humor: "medium",
      emoji: "sometimes",
      message_length: "short",
    };
    expect(agentAvatarSpec(SEED, { ...style })).toEqual(agentAvatarSpec(SEED, style));
  });

  it("口調で目、ユーモアで口、絵文字で頬ときらめき、長さで吹き出しの点の数が決まる", () => {
    const pickFace = (style: Record<string, unknown>) => {
      const { eyes, mouth, blush, sparkles, bubbleDots } = agentAvatarSpec(SEED, style);
      return { eyes, mouth, blush, sparkles, bubbleDots };
    };
    expect(
      pickFace({ tone: "polite", humor: "low", emoji: "none", message_length: "short" }),
    ).toEqual({ eyes: "calm", mouth: "small", blush: false, sparkles: false, bubbleDots: 1 });
    expect(
      pickFace({ tone: "casual", humor: "medium", emoji: "sometimes", message_length: "medium" }),
    ).toEqual({ eyes: "sparkle", mouth: "smile", blush: true, sparkles: false, bubbleDots: 2 });
    expect(
      pickFace({ tone: "adaptive", humor: "high", emoji: "often", message_length: "long" }),
    ).toEqual({ eyes: "smile", mouth: "grin", blush: true, sparkles: true, bubbleDots: 3 });
  });

  it("知らない値・まだない値は、おだやかな既定の表情（吹き出しなし）", () => {
    const expected = { eyes: "calm", mouth: "small", blush: false, sparkles: false, bubbleDots: 0 };
    for (const style of [null, undefined, {}, { tone: "shouting", humor: 3, emoji: ["often"] }]) {
      const { eyes, mouth, blush, sparkles, bubbleDots } = agentAvatarSpec(SEED, style);
      expect({ eyes, mouth, blush, sparkles, bubbleDots }).toEqual(expected);
    }
    // 名前の一部（toString など）を値として読まない
    expect(agentAvatarSpec(SEED, { tone: "toString" }).eyes).toBe("calm");
  });

  it("利用者が多ければ、色・形・頭の飾りはどれも出てくる（偏らない）", () => {
    const seen = { palette: new Set<string>(), body: new Set<string>(), crown: new Set<string>() };
    for (let i = 0; i < 400; i += 1) {
      const spec = agentAvatarSpec(`user-${i}`, {});
      seen.palette.add(spec.palette);
      seen.body.add(spec.body);
      seen.crown.add(spec.crown);
    }
    expect(seen.palette.size).toBe(AVATAR_PALETTES.length);
    expect(seen.body.size).toBe(AVATAR_BODIES.length);
    expect(seen.crown.size).toBe(AVATAR_CROWNS.length);
  });
});

describe("agentAvatarDrawing", () => {
  const numbersOf = (shape: AvatarShape): number[] => {
    if (shape.kind === "path") return (shape.d.match(/-?\d+(\.\d+)?/g) ?? []).map(Number);
    if (shape.kind === "circle") return [shape.cx, shape.cy, shape.r];
    return [shape.cx, shape.cy, shape.rx, shape.ry];
  };

  it("どの組み合わせでも、図形は描く範囲（0〜120）に収まり、塗りの名前はすべて色がある", () => {
    for (let i = 0; i < 160; i += 1) {
      const spec = agentAvatarSpec(`user-${i}`, {
        tone: ["polite", "casual", "adaptive"][i % 3],
        humor: ["low", "medium", "high"][i % 3],
        emoji: ["none", "sometimes", "often"][(i >> 1) % 3],
        message_length: ["short", "medium", "long"][(i >> 2) % 3],
      });
      const drawing = agentAvatarDrawing(spec);
      expect(drawing.size).toBe(120);
      for (const shape of drawing.shapes) {
        for (const value of numbersOf(shape)) {
          expect(Number.isFinite(value)).toBe(true);
          expect(value).toBeGreaterThanOrEqual(0);
          expect(value).toBeLessThanOrEqual(120);
        }
        for (const paint of [shape.fill, shape.stroke]) {
          if (paint === undefined || paint === "none" || paint === "body") continue;
          expect(drawing.colors[paint]).toMatch(/^#[0-9a-f]{6}$/);
        }
      }
    }
  });

  it("小さく出すとき（compact）は、吹き出しときらめきを省き、顔は残す", () => {
    const spec = agentAvatarSpec(SEED, {
      tone: "casual",
      humor: "high",
      emoji: "often",
      message_length: "long",
    });
    const full = agentAvatarDrawing(spec).shapes;
    const compact = agentAvatarDrawing(spec, { compact: true }).shapes;
    expect(full.some((s) => s.fill === "bubble")).toBe(true);
    expect(full.some((s) => s.fill === "sparkle" && s.kind === "path")).toBe(true);
    expect(compact.some((s) => s.fill === "bubble")).toBe(false);
    // 頭の飾りの光の輪も sparkle の色なので、きらめきは path の数で比べる
    const sparkleStars = (shapes: AvatarShape[]) =>
      shapes.filter((s) => s.kind === "path" && s.fill === "sparkle").length;
    expect(sparkleStars(full)).toBe(3);
    expect(sparkleStars(compact)).toBe(0);
    expect(compact.filter((s) => s.fill === "face").length).toBeGreaterThan(0);
    expect(compact.some((s) => s.fill === "tongue")).toBe(true);
  });

  it("体の色は、選ばれた色のグラデーション", () => {
    const spec = agentAvatarSpec(SEED, {});
    const palette = AVATAR_PALETTES.find((p) => p.key === spec.palette)!;
    const drawing = agentAvatarDrawing(spec);
    expect(drawing.gradient).toEqual({ from: palette.from, to: palette.to });
    expect(drawing.colors.accent).toBe(palette.accent);
    expect(drawing.shapes.filter((s) => s.fill === "body")).toHaveLength(1);
  });
});

describe("agentGreeting", () => {
  it("口調で言い方、長さで文の数、絵文字で絵文字が変わる", () => {
    expect(agentGreeting({ tone: "polite", message_length: "medium", emoji: "none" })).toBe(
      "はじめまして。あなたのAIです。よろしくお願いします。",
    );
    expect(agentGreeting({ tone: "casual", message_length: "short", emoji: "often" })).toBe(
      "やっほー！あなたのAIだよ。✨😊",
    );
    expect(agentGreeting({ tone: "adaptive", message_length: "long", emoji: "sometimes" })).toBe(
      "はじめまして！あなたのAIです。よろしくお願いします。お相手に合わせて、あなたらしくお話ししますね。😊",
    );
  });

  it("話し方が分からないときは、丁寧な2文", () => {
    expect(agentGreeting(null)).toBe("はじめまして。あなたのAIです。よろしくお願いします。");
  });
});

describe("agentBirthStep", () => {
  it("時間とともに段を進め、最後の段で止まる", () => {
    const { stepMs, steps } = AGENT_BIRTH_TEXT;
    expect(agentBirthStep(-5)).toBe(0);
    expect(agentBirthStep(0)).toBe(0);
    expect(agentBirthStep(stepMs - 1)).toBe(0);
    expect(agentBirthStep(stepMs)).toBe(1);
    expect(agentBirthStep(stepMs * 100)).toBe(steps.length - 1);
  });
});
