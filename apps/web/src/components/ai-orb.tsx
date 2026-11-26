import { SparkleIcon } from "@/components/icons";

/**
 * あなたのAIの光の玉（設計判断 116）。光の粒がまわりを回り、玉がゆっくり光る。
 * AIが話す前の待ち時間（ホーム）に、AIが動いていることを見せる。飾りなので読み上げない
 */
export function AiOrb({ size = 64 }: { size?: number }) {
  return (
    <span
      aria-hidden="true"
      className="relative mx-auto flex items-center justify-center"
      style={{ width: size, height: size }}
    >
      <span className="ai-orbit" />
      <span className="ai-orbit reverse" />
      <span className="ai-orb-core absolute inset-0 animate-breathe rounded-full" />
      <SparkleIcon
        width={Math.round(size * 0.42)}
        height={Math.round(size * 0.42)}
        className="relative animate-sparkle text-white"
      />
    </span>
  );
}
