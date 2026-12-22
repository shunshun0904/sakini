"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { rememberTappedPhoto } from "@/lib/tapped-photo";

/** お相手のプロフィールへのリンク。押したカードの写真を覚え、読み込み中の枠にすぐ出す（lib/tapped-photo.ts） */
export function ProposalLink({
  proposalId,
  href,
  photoUrl,
  className,
  children,
}: {
  proposalId: string;
  href: string;
  photoUrl: string | undefined;
  className: string;
  children: ReactNode;
}) {
  return (
    <Link
      href={href}
      className={className}
      onClick={() => rememberTappedPhoto(proposalId, photoUrl)}
    >
      {children}
    </Link>
  );
}
