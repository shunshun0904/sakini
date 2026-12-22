import { ViewTransition } from "react";
import { TALK_TEXT } from "@sakini/shared";
import { PhotoPlaceholder } from "@/components/avatar";
import { CompatibilityBadge } from "@/components/compatibility-badge";
import { HeartIcon, SparkleIcon } from "@/components/icons";
import { LiveDot } from "@/components/live-dot";
import { ProposalLink } from "@/components/proposal-link";
import { proposalPhotoName } from "@/lib/proposal-photo-name";

/**
 * お相手のカード（写真を大きく見せる）。ホームとお相手の画面で使う。
 * AIが紹介したお相手なので、ふちに回る光を付ける。AI どうしが話している途中は、何日目かを出す
 * （判定の理由と相性の目安は、会話が終わってから。設計判断 197）
 */
export function ProposalCard({
  proposalId,
  href,
  name,
  age,
  area,
  photoUrl,
  lazy = false,
  interests,
  highlight,
  highlightLabel,
  note,
  compatibility,
  talking,
  liked = false,
}: {
  proposalId: string;
  href: string;
  name: string;
  age: number | null;
  area: string | undefined;
  photoUrl: string | undefined;
  /** 画面の下のほうに並ぶカード。写真を、近づいてから読む */
  lazy?: boolean;
  interests: string[];
  highlight: string | undefined;
  /** highlight の見出し（前の流れは「AIどうしの会話から」、数晩の会話は「AIの感想」） */
  highlightLabel: string;
  /** カードの下の一言（回答期限・いいねを受け付け始める時刻・返事待ちなど） */
  note: string;
  /** 相性の目安（％。設計判断 90）。null なら出さない */
  compatibility: number | null;
  /** AI どうしが話している途中なら、見えている所まで何日目か・全部で何日か・続きの届くころ。途中でなければ null */
  talking: { day: number | null; days: number | null; next: string } | null;
  /** いいねを送って、お相手の返事を待っている */
  liked?: boolean;
}) {
  return (
    <ProposalLink
      proposalId={proposalId}
      href={href}
      photoUrl={photoUrl}
      className="group ai-ring block rounded-[var(--radius-card)] transition-transform duration-300 ease-out hover:-translate-y-0.5 active:scale-[0.99]"
    >
      <div className="glass sheen overflow-hidden rounded-[inherit]">
        {/* 写真がないときは、空いた場所を大きく取らない */}
        <div
          className={`relative w-full overflow-hidden ${photoUrl ? "aspect-[4/5]" : "aspect-[4/3]"}`}
        >
          <ViewTransition name={proposalPhotoName(proposalId)} share="morph" default="none">
            {photoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={photoUrl}
                alt=""
                loading={lazy ? "lazy" : "eager"}
                decoding="async"
                className="h-full w-full object-cover transition-transform duration-700 ease-out group-hover:scale-[1.04]"
              />
            ) : (
              // 住まいが返らないお相手（見えなくなった人）には、写真がないとは書かない（設計判断 236）
              <PhotoPlaceholder
                name={name}
                note={area !== undefined}
                className="h-full w-full pb-10"
              />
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
          {talking ? (
            <div className="space-y-0.5">
              <p className="flex items-center gap-2 text-sm font-bold text-brand-strong">
                <LiveDot />
                {TALK_TEXT.progress(talking.day, talking.days)}
              </p>
              {/* 続きの届くころ（設計判断 242） */}
              <p className="text-xs text-muted">{talking.next}</p>
            </div>
          ) : null}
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
                {highlightLabel}
              </p>
              <p className="mt-0.5">{highlight}</p>
            </div>
          ) : null}
          <p className="flex items-center gap-1 text-xs text-muted">
            {liked ? (
              <HeartIcon filled width={12} height={12} className="shrink-0 text-heart" />
            ) : null}
            {note}
          </p>
        </div>
      </div>
    </ProposalLink>
  );
}
