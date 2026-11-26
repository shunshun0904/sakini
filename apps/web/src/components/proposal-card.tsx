import Link from "next/link";
import { COMPATIBILITY_TEXT } from "@sakini/shared";
import { PhotoPlaceholder } from "@/components/avatar";
import { SparkleIcon } from "@/components/icons";
import { formatDateTime } from "@/lib/format";

/**
 * お相手のカード（写真を大きく見せる）。ホームとお相手の画面で使う。
 */
export function ProposalCard({
  href,
  name,
  age,
  area,
  photoUrl,
  interests,
  highlight,
  expiresAt,
  compatibility,
}: {
  href: string;
  name: string;
  age: number | null;
  area: string | undefined;
  photoUrl: string | undefined;
  interests: string[];
  highlight: string | undefined;
  expiresAt: string;
  /** 相性の目安（％。設計判断 90）。null なら出さない */
  compatibility: number | null;
}) {
  return (
    <Link
      href={href}
      className="block overflow-hidden rounded-[var(--radius-card)] border border-line bg-surface shadow-[0_8px_24px_rgba(44,49,53,0.08)] transition-transform active:scale-[0.99]"
    >
      <div className="relative aspect-[4/5] w-full">
        {photoUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={photoUrl} alt="" className="h-full w-full object-cover" />
        ) : (
          <PhotoPlaceholder name={name} className="h-full w-full" />
        )}
        <span className="absolute left-3 top-3 flex items-center gap-1 rounded-full bg-surface/95 px-3 py-1 text-xs font-bold text-brand-strong">
          <SparkleIcon width={13} height={13} />
          AIマッチング
        </span>
        {compatibility !== null ? (
          <span
            className="absolute right-3 top-3 rounded-full bg-brand px-3 py-1 text-xs font-extrabold text-white"
            title={COMPATIBILITY_TEXT.note}
          >
            {COMPATIBILITY_TEXT.label(compatibility)}
          </span>
        ) : null}
        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-scrim/75 to-transparent px-4 pb-3 pt-12 text-white">
          <p className="text-2xl font-extrabold leading-tight">
            {name}
            {age !== null ? <span className="ml-2 text-lg font-bold">{age}歳</span> : null}
          </p>
          {area ? <p className="text-sm opacity-90">{area}</p> : null}
        </div>
      </div>
      <div className="space-y-3 p-4">
        {interests.length > 0 ? (
          <ul className="flex flex-wrap gap-1.5" aria-label="趣味">
            {interests.slice(0, 5).map((label) => (
              <li
                key={label}
                className="rounded-full bg-brand-soft px-2.5 py-0.5 text-xs font-bold text-brand-strong"
              >
                {label}
              </li>
            ))}
          </ul>
        ) : null}
        {highlight ? (
          <div className="rounded-2xl bg-canvas px-3 py-2 text-sm">
            <p className="flex items-center gap-1 text-xs font-bold text-brand-strong">
              <SparkleIcon width={14} height={14} />
              AIどうしの会話から
            </p>
            <p className="mt-0.5">{highlight}</p>
          </div>
        ) : null}
        <p className="text-xs text-muted">回答期限：{formatDateTime(expiresAt)}</p>
      </div>
    </Link>
  );
}
