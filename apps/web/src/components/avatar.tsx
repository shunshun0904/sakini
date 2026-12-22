import { COUNTERPART_PROFILE_TEXT } from "@sakini/shared";

/**
 * 丸い顔写真。写真がないときは、名前の頭文字をティールの丸に出す。
 * 名前を横に表示するので、画像の代替テキストは空にする（読み上げの重複を避ける）。
 */
export function Avatar({
  name,
  url,
  size = 48,
  ring = false,
  className = "",
}: {
  name: string;
  url?: string | null;
  size?: number;
  ring?: boolean;
  className?: string;
}) {
  const style = { width: size, height: size };
  const ringClass = ring ? "ring-2 ring-brand ring-offset-2 ring-offset-surface" : "";
  if (url) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={url}
        alt=""
        style={style}
        className={`shrink-0 rounded-full bg-line object-cover ${ringClass} ${className}`}
      />
    );
  }
  return (
    <span
      aria-hidden="true"
      style={{ ...style, fontSize: Math.round(size * 0.42) }}
      className={`flex shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-brand-light to-brand font-bold text-white ${ringClass} ${className}`}
    >
      {name.slice(0, 1) || "？"}
    </span>
  );
}

/**
 * 新しい本マッチングのお相手の顔写真。まわりを光の輪が回る（ホームとメッセージの画面。設計判断 116）
 */
export function NewMatchAvatar({ name, url }: { name: string; url?: string | null }) {
  return (
    <span className="ai-ring block rounded-full [--ring:2.5px]">
      <Avatar name={name} url={url} size={64} className="ring-2 ring-canvas" />
    </span>
  );
}

/**
 * 写真がないときの大きな背景（お相手のカードとプロフィール）。やわらかい地に、頭文字の丸を置く。
 * 写真を登録していないだけと分かるように、ひとこと添える（設計判断 243）
 */
export function PhotoPlaceholder({
  name,
  note = true,
  className = "",
}: {
  name: string;
  /** 「写真はまだありません」を出すか（関係が終わって見えないときと、小さいカードでは出さない） */
  note?: boolean;
  className?: string;
}) {
  return (
    <div
      className={`flex flex-col items-center justify-center gap-2 bg-[radial-gradient(circle_at_30%_20%,color-mix(in_srgb,var(--color-glow-1)_28%,transparent),transparent_60%),radial-gradient(circle_at_80%_85%,color-mix(in_srgb,var(--color-glow-3)_24%,transparent),transparent_60%)] bg-brand-soft ${className}`}
    >
      <span
        aria-hidden="true"
        className="flex size-20 items-center justify-center rounded-full bg-gradient-to-br from-brand-light to-brand text-4xl font-bold text-white"
      >
        {name.slice(0, 1) || "？"}
      </span>
      {note ? (
        <span className="text-xs font-bold text-brand-strong">
          {COUNTERPART_PROFILE_TEXT.noPhoto}
        </span>
      ) : null}
    </div>
  );
}
