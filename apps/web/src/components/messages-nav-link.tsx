"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { PATHS } from "@sakini/shared";
import { getSupabaseBrowserClient } from "@/lib/supabase/browser";

/** 既読にしたなど、未読の数が変わったことを知らせるイベント */
export const UNREAD_CHANGED_EVENT = "sakini:unread-changed";

/** 画面上部の「メッセージ」。未読があれば数を出す（画面を移ったときと、既読にしたときに数え直す） */
export function MessagesNavLink() {
  const pathname = usePathname();
  const [unread, setUnread] = useState(0);

  useEffect(() => {
    let cancelled = false;
    const refresh = () => {
      void getSupabaseBrowserClient()
        .rpc("unread_message_count")
        .then(({ data }) => {
          if (!cancelled) setUnread(typeof data === "number" ? data : 0);
        });
    };
    refresh();
    window.addEventListener(UNREAD_CHANGED_EVENT, refresh);
    return () => {
      cancelled = true;
      window.removeEventListener(UNREAD_CHANGED_EVENT, refresh);
    };
  }, [pathname]);

  return (
    <Link
      href={PATHS.messages}
      className="relative text-muted hover:text-ink"
      aria-label={unread > 0 ? `メッセージ（未読${unread}件）` : undefined}
    >
      メッセージ
      {unread > 0 ? (
        <span
          aria-hidden
          className="absolute -right-3 -top-2 min-w-5 rounded-full bg-brand px-1 text-center text-[10px] font-bold leading-5 text-white"
        >
          {unread > 99 ? "99+" : unread}
        </span>
      ) : null}
    </Link>
  );
}
