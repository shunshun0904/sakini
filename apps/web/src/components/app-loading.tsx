"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ViewTransition, type ReactNode } from "react";
import { DISCOVER_TEXT, PATHS, PROPOSAL_LIST_TEXT } from "@sakini/shared";
import { ChevronLeftIcon } from "@/components/icons";
import { PageTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { appScreenFor, type AppScreen } from "@/lib/app-screen";
import { proposalPhotoName } from "@/lib/proposal-photo-name";
import { tappedPhotoFor } from "@/lib/tapped-photo";

/**
 * アプリの画面の読み込み中の枠（app/(app)/loading.tsx。設計判断 239）。押した直後に、これから開く画面と同じ形の
 * 灰色の枠を出し、サーバーの返事が届いたら中身に入れ替わる。どの loading.tsx も同じこの部品を使い、開こうとしている
 * URL から形を選ぶ（画面ごとに別の枠にすると、ホームから詳細の画面を開くときに、一覧の枠が先に出てしまう）
 */
export function AppLoading() {
  const pathname = usePathname();
  const screen = appScreenFor(pathname);
  return (
    <div data-app-loading={screen}>
      <p role="status" className="sr-only">
        読み込んでいます
      </p>
      {/* 見出しは本物と同じ文字を出すが、読み上げは中身が届いてからにする */}
      <div aria-hidden="true">{shape(screen, pathname)}</div>
    </div>
  );
}

function shape(screen: AppScreen, pathname: string): ReactNode {
  const id = pathname.split("/")[2] ?? "";
  switch (screen) {
    case "home":
      return <HomeShape />;
    case "discover":
      return (
        <Titled title={DISCOVER_TEXT.title} lead={DISCOVER_TEXT.lead}>
          <CardShape />
        </Titled>
      );
    case "proposals":
      return (
        <Titled title="お相手" lead={PROPOSAL_LIST_TEXT.lead}>
          <CardShape />
        </Titled>
      );
    case "proposal":
      return <ProposalShape id={id} />;
    case "messages":
      return (
        <Titled title="メッセージ">
          <RowsShape rows={5} avatar />
        </Titled>
      );
    case "chat":
      return <ChatShape />;
    case "mypage":
      return <MypageShape />;
    case "settings":
      return (
        <Titled title="設定">
          <RowsShape rows={6} />
        </Titled>
      );
    default:
      return (
        <div className="space-y-6">
          <Skeleton className="h-7 w-1/2" />
          <Paragraph />
          <RowsShape rows={3} />
        </div>
      );
  }
}

function Titled({ title, lead, children }: { title: string; lead?: string; children: ReactNode }) {
  return (
    <div className="space-y-6">
      <PageTitle title={title} lead={lead} />
      {children}
    </div>
  );
}

function Paragraph() {
  return (
    <div className="space-y-2">
      <Skeleton className="h-4 w-full" />
      <Skeleton className="h-4 w-11/12" />
      <Skeleton className="h-4 w-2/3" />
    </div>
  );
}

/** 写真のカード（ホーム・お相手・さがす）。お相手がまだいない人もいるので、本物の写真より低くしておく */
function CardShape() {
  return (
    <div className="overflow-hidden rounded-[var(--radius-card)] border border-line/70 bg-surface">
      <Skeleton rounded="rounded-none" className="h-64 w-full" />
      <div className="space-y-3 p-4">
        <Skeleton className="h-4 w-3/4" />
        <Skeleton className="h-4 w-1/2" />
      </div>
    </div>
  );
}

function RowsShape({ rows, avatar = false }: { rows: number; avatar?: boolean }) {
  return (
    <div className="divide-y divide-line/70 overflow-hidden rounded-[var(--radius-card)] border border-line/70 bg-surface">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex items-center gap-3 px-4 py-3">
          {avatar ? <Skeleton rounded="rounded-full" className="size-12 shrink-0" /> : null}
          <div className="flex-1 space-y-2 py-1">
            <Skeleton className="h-4 w-1/3" />
            <Skeleton className="h-3.5 w-3/4" />
          </div>
        </div>
      ))}
    </div>
  );
}

function HomeShape() {
  return (
    <div className="space-y-8">
      <div className="flex items-start gap-4">
        <div className="flex-1 space-y-2">
          <Skeleton className="h-4 w-2/5" />
          <Skeleton className="h-7 w-11/12" />
          <Skeleton className="h-7 w-2/3" />
        </div>
        <Skeleton rounded="rounded-full" className="size-16 shrink-0" />
      </div>
      <CardShape />
    </div>
  );
}

function ProposalShape({ id }: { id: string }) {
  const photo = tappedPhotoFor(id);
  return (
    <div className="space-y-5">
      <Link
        href={PATHS.proposals}
        tabIndex={-1}
        className="-ml-1 inline-flex items-center gap-0.5 text-sm font-bold text-muted"
      >
        <ChevronLeftIcon width={18} height={18} />
        お相手
      </Link>
      <div className="-mx-4 px-4">
        <div className="w-[88%]">
          <ViewTransition name={proposalPhotoName(id)} share="morph" default="none">
            {photo ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={photo}
                alt=""
                className="aspect-[4/5] w-full rounded-[var(--radius-card)] bg-line object-cover"
              />
            ) : (
              <Skeleton rounded="rounded-[var(--radius-card)]" className="aspect-[4/5] w-full" />
            )}
          </ViewTransition>
        </div>
      </div>
      <div className="space-y-2">
        <Skeleton rounded="rounded-full" className="h-6 w-32" />
        <Skeleton className="h-7 w-1/2" />
        <Skeleton className="h-4 w-1/3" />
      </div>
      <Paragraph />
    </div>
  );
}

function ChatShape() {
  return (
    <div className="space-y-4">
      <div className="-mx-4 -mt-5 flex items-center gap-2 border-b border-line bg-surface px-2 py-2">
        <Link
          href={PATHS.messages}
          tabIndex={-1}
          className="flex size-10 items-center justify-center rounded-full text-ink"
        >
          <ChevronLeftIcon />
        </Link>
        <Skeleton rounded="rounded-full" className="size-9" />
        <Skeleton className="h-4 w-28" />
      </div>
      <Skeleton rounded="rounded-2xl" className="h-10 w-3/5" />
      <Skeleton rounded="rounded-2xl" className="ml-auto h-10 w-1/2" />
      <Skeleton rounded="rounded-2xl" className="h-16 w-2/3" />
      <Skeleton rounded="rounded-2xl" className="ml-auto h-10 w-2/5" />
    </div>
  );
}

function MypageShape() {
  return (
    <div className="space-y-6">
      <div className="flex flex-col items-center gap-3 rounded-[var(--radius-card)] border border-line/70 bg-surface px-6 pb-6 pt-8">
        <Skeleton rounded="rounded-full" className="size-26" />
        <Skeleton className="h-7 w-1/3" />
        <Skeleton className="h-4 w-1/4" />
        <Skeleton rounded="rounded-full" className="mt-2 h-12 w-full" />
      </div>
      <RowsShape rows={3} />
    </div>
  );
}
