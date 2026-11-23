"use client";

import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { getSupabaseBrowserClient } from "@/lib/supabase/browser";

/** 既読にしたなど、未読の数が変わったことを知らせるイベント */
export const UNREAD_CHANGED_EVENT = "sakini:unread-changed";

/** 未読のメッセージの数（画面を移ったときと、既読にしたときに数え直す） */
export function useUnreadCount(): number {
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

  return unread;
}
