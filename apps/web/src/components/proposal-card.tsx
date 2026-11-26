import Link from "next/link";
import { ViewTransition } from "react";
import { PhotoPlaceholder } from "@/components/avatar";
import { CompatibilityBadge } from "@/components/compatibility-badge";
import { SparkleIcon } from "@/components/icons";
import { formatDateTime } from "@/lib/format";

/**
 * お相手の写真の名前（View Transitions）。カードとプロフィールの画面で同じ名前にすると、
 * 画面を切り替えるときに、写真がカードからプロフィールの大きな写真へそのまま広がる（設計判断 116）
 */
export function proposalPhotoName(proposalId: string): string {
  return `proposal-photo-${proposalId}`;
}

/**
 * お相手のカード（写真を大きく見せる）。ホームとお相手の画面で使う。
 * AIが紹介したお相手なので、ふちに回る光を付ける
 */
export function ProposalCard({
  proposalId,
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
  proposalId: string;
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
      className="group ai-ring block rounded-[var(--radius-card)] transition-transform duration-300 ease-out hover:-translate-y-0.5 active:scale-[0.99]"
    >
      <div className="glass sheen overflow-hidden rounded-[inherit]">
        <div className="relative aspect-[4/5] w-full overflow-hidden">
          <ViewTransition name={proposalPhotoName(proposalId)} share="morph" default="none">
            {photoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={photoUrl}
                alt=""
                className="h-full w-full object-cover transition-transform duration-700 ease-out group-hover:scale-[1.04]"
              />
            ) : (
              <PhotoPlaceholder name={name} className="h-full w-full" />
            )}
          </ViewTransition>
          <span className="glass absolute left-3 top-3 flex items-center gap-1 rounded-full px-3 py-1 text-xs font-bold text-brand-strong">
            <SparkleIcon width={13} height={13} />
            AIマッチング
          </span>
          {compatibility !== null ? (
            <CompatibilityBadge percent={compatibility} className="absolute right-3 top-3" />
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
            <div className="relative overflow-hidden rounded-2xl bg-brand-soft/70 py-2 pl-4 pr-3 text-sm">
              <span
                aria-hidden="true"
                className="absolute inset-y-2 left-0 w-1 rounded-full bg-[linear-gradient(to_bottom,var(--color-glow-1),var(--color-glow-3))]"
              />
              <p className="flex items-center gap-1 text-xs font-bold text-brand-strong">
                <SparkleIcon width={14} height={14} />
                AIどうしの会話から
              </p>
              <p className="mt-0.5">{highlight}</p>
            </div>
          ) : null}
          <p className="text-xs text-muted">回答期限：{formatDateTime(expiresAt)}</p>
        </div>
      </div>
    </Link>
  );
}
