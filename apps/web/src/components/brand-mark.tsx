/**
 * Sakini の S のマーク（ブラウザのタブのアイコンと同じ形）。ロゴの文字の横に添える。
 * 形を変えたら、src/app/icon.svg もそろえる。アプリとホーム画面のアイコンは別の画像（scripts/render-icons.mjs。設計判断 169）
 */
export function BrandMark({ size = 28, className }: { size?: number; className?: string }) {
  return (
    <svg
      viewBox="0 0 1024 1024"
      width={size}
      height={size}
      className={className}
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient id="sakini-mark-bg" x1="0" y1="1" x2="1" y2="0">
          <stop offset="0" stopColor="#0a5f5b" />
          <stop offset="0.55" stopColor="#0e7c76" />
          <stop offset="1" stopColor="#5fd0c2" />
        </linearGradient>
      </defs>
      <rect width="1024" height="1024" rx="229" fill="url(#sakini-mark-bg)" />
      <path d="M 512 514 A 132 132 0 1 1 398 712" fill="none" stroke="#b9efe7" strokeWidth={112} />
      <circle cx="398" cy="712" r="56" fill="#b9efe7" />
      <path d="M 626 316 A 132 132 0 1 0 512 514" fill="none" stroke="#ffffff" strokeWidth={112} />
      <circle cx="626" cy="316" r="56" fill="#ffffff" />
      <path
        fill="#ffffff"
        d="M 752 176 Q 762 236 822 246 Q 762 256 752 316 Q 742 256 682 246 Q 742 236 752 176 Z"
      />
    </svg>
  );
}
