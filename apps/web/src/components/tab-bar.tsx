"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ComponentType, SVGProps } from "react";
import { PATHS } from "@sakini/shared";
import { ChatIcon, HeartIcon, HomeIcon, SearchIcon, UserIcon } from "@/components/icons";
import { useUnreadCount } from "@/components/unread";

type Tab = {
  href: string;
  label: string;
  icon: ComponentType<SVGProps<SVGSVGElement> & { filled?: boolean }>;
  active: (path: string) => boolean;
};

const TABS: Tab[] = [
  { href: PATHS.home, label: "ホーム", icon: HomeIcon, active: (p) => p === PATHS.home },
  // さがす（設計判断 122）：一覧から選んだお相手とも、その夜にあなたのAIが話す
  {
    href: PATHS.discover,
    label: "さがす",
    icon: SearchIcon,
    active: (p) => p.startsWith(PATHS.discover),
  },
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

/**
 * 画面下のタブ（ホーム・さがす・お相手・メッセージ・マイページ）。
 * 選んでいるタブの後ろに光の札があり、タブを切り替えると札がすべって移る（設計判断 116）
 */
export function TabBar() {
  const pathname = usePathname();
  const unread = useUnreadCount();
  if (hidden(pathname)) return null;
  const activeIndex = TABS.findIndex((tab) => tab.active(pathname));

  return (
    <nav
      aria-label="メイン"
      // すりガラス。画面を切り替えても動かさない（globals.css の tab-bar）
      style={{ viewTransitionName: "tab-bar" }}
      className="fixed inset-x-0 bottom-0 z-20 border-t border-line/60 bg-surface/75 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl backdrop-saturate-150"
    >
      <ul className="relative mx-auto grid max-w-md grid-cols-5">
        {/* 選んでいるタブの光の札（どのタブでもない画面では消す） */}
        <span
          aria-hidden="true"
          className={`pointer-events-none absolute inset-y-1.5 left-0 w-1/5 px-2 transition-[translate,opacity] duration-500 ease-[var(--ease-spring)] ${
            activeIndex < 0 ? "opacity-0" : "opacity-100"
          }`}
          style={{ translate: `${Math.max(activeIndex, 0) * 100}% 0` }}
        >
          <span className="block h-full rounded-2xl bg-brand-soft/80 shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--color-glow-1)_30%,transparent),0_6px_20px_-8px_color-mix(in_srgb,var(--color-glow-1)_70%,transparent)]" />
          <span className="absolute -top-1.5 left-1/2 h-0.5 w-8 -translate-x-1/2 rounded-full bg-[linear-gradient(90deg,var(--color-glow-1),var(--color-glow-2))] shadow-[0_0_10px_var(--color-glow-1)]" />
        </span>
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
                className={`relative flex h-16 flex-col items-center justify-center gap-0.5 text-[11px] transition-colors ${
                  active ? "font-bold text-brand dark:text-brand-strong" : "text-muted"
                }`}
              >
                <Icon
                  filled={active && tab.href === PATHS.proposals}
                  className={active ? "animate-pop" : undefined}
                />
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
