"use client";

import Link from "next/link";
import { PATHS } from "@sakini/shared";
import { Avatar } from "@/components/avatar";
import { HeartIcon } from "@/components/icons";

/** 本マッチング成立のお祝いの画面（いいねした直後に出す） */
export function MatchCelebration({
  matchId,
  myName,
  myPhotoUrl,
  counterpartName,
  counterpartPhotoUrl,
  onClose,
}: {
  matchId: string;
  myName: string;
  myPhotoUrl: string | undefined;
  counterpartName: string;
  counterpartPhotoUrl: string | undefined;
  onClose: () => void;
}) {
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="matched-title"
      className="fixed inset-0 z-40 flex flex-col items-center justify-center bg-gradient-to-b from-brand to-brand-strong px-6 text-center text-white"
    >
      <div className="flex items-center">
        <Avatar name={myName} url={myPhotoUrl} size={104} className="ring-4 ring-white" />
        <span className="z-10 -mx-3 flex size-12 items-center justify-center rounded-full bg-white text-brand shadow-lg">
          <HeartIcon filled width={26} height={26} />
        </span>
        <Avatar
          name={counterpartName}
          url={counterpartPhotoUrl}
          size={104}
          className="ring-4 ring-white"
        />
      </div>
      <h2 id="matched-title" className="mt-8 text-3xl font-extrabold">
        本マッチングしました！
      </h2>
      <p className="mt-3 leading-relaxed text-white/90">
        {counterpartName}さんも、あなたに「いいね」しました。
        <br />
        さっそくメッセージを送ってみましょう。
      </p>
      <div className="mt-10 w-full max-w-sm space-y-3">
        <Link
          href={`${PATHS.messages}/${matchId}`}
          className="flex h-14 w-full items-center justify-center rounded-full bg-white font-bold text-brand-strong"
        >
          メッセージを送る
        </Link>
        <button type="button" onClick={onClose} className="h-12 w-full font-bold text-white/90">
          あとで
        </button>
      </div>
    </div>
  );
}
