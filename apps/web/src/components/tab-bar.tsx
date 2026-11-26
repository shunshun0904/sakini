"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ComponentType, SVGProps } from "react";
import { PATHS } from "@sakini/shared";
import { ChatIcon, HeartIcon, HomeIcon, UserIcon } from "@/components/icons";
import { useUnreadCount } from "@/components/unread";

type Tab = {
  href: string;
  label: string;
  icon: ComponentType<SVGProps<SVGSVGElement> & { filled?: boolean }>;
  active: (path: string) => boolean;
};

const TABS: Tab[] = [
  { href: PATHS.home, label: "ホーム", icon: HomeIcon, active: (p) => p === PATHS.home },
  {
    href: PATHS.proposals,
    label: "お相手",
    icon: HeartIcon,
    active: (p) => p.startsWith(PATHS.proposals),
  },
  {
    href: PATHS.messages,
    label: "メッセージ",
    icon: ChatIcon,
    active: (p) => p.startsWith(PATHS.messages),
  },
  {
    href: PATHS.mypage,
    label: "マイページ",
    icon: UserIcon,
    active: (p) => p.startsWith(PATHS.mypage) || p.startsWith(PATHS.settings),
  },
];

/** 詳細の画面（プロフィールとチャット）では、下部の操作欄を優先してタブを出さない */
function hidden(path: string): boolean {
  return /^\/(proposals|messages)\/[^/]+/.test(path);
}

/** 画面下のタブ（ホーム・お相手・メッセージ・マイページ） */
export function TabBar() {
  const pathname = usePathname();
  const unread = useUnreadCount();
  if (hidden(pathname)) return null;

  return (
    <nav
      aria-label="メイン"
      // すりガラス。画面を切り替えても動かさない（globals.css の tab-bar）
      style={{ viewTransitionName: "tab-bar" }}
      className="fixed inset-x-0 bottom-0 z-20 border-t border-line/60 bg-surface/75 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl backdrop-saturate-150"
    >
      <ul className="mx-auto grid max-w-md grid-cols-4">
        {TABS.map((tab) => {
          const active = tab.active(pathname);
          const Icon = tab.icon;
          const badge = tab.href === PATHS.messages && unread > 0 ? unread : 0;
          return (
            <li key={tab.href}>
              <Link
                href={tab.href}
                aria-current={active ? "page" : undefined}
                aria-label={badge > 0 ? `${tab.label}（未読${badge}件）` : undefined}
                className={`relative flex h-16 flex-col items-center justify-center gap-0.5 text-[11px] ${
                  active ? "font-bold text-brand dark:text-brand-strong" : "text-muted"
                }`}
              >
                <Icon filled={active && tab.href === PATHS.proposals} />
                {tab.label}
                {badge > 0 ? (
                  <span
                    aria-hidden="true"
                    className="absolute left-1/2 top-2 ml-2 min-w-5 animate-pop rounded-full bg-brand px-1 text-center text-[10px] font-bold leading-5 text-white ring-2 ring-surface"
                  >
                    {badge > 99 ? "99+" : badge}
                  </span>
                ) : null}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
