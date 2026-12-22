import { PATHS } from "@sakini/shared";

/** 読み込み中の枠の形（components/app-loading.tsx） */
export type AppScreen =
  | "home"
  | "discover"
  | "proposals"
  | "proposal"
  | "messages"
  | "chat"
  | "mypage"
  | "settings"
  | "other";

const LISTS: [string, AppScreen][] = [
  [PATHS.home, "home"],
  [PATHS.discover, "discover"],
  [PATHS.proposals, "proposals"],
  [PATHS.messages, "messages"],
  [PATHS.mypage, "mypage"],
  [PATHS.settings, "settings"],
];

/** 開こうとしている画面から、読み込み中の枠の形を決める。どれでもなければ、見出しと段落だけの枠にする */
export function appScreenFor(pathname: string): AppScreen {
  if (/^\/proposals\/[^/]+$/.test(pathname)) return "proposal";
  if (/^\/messages\/[^/]+$/.test(pathname)) return "chat";
  return LISTS.find(([path]) => path === pathname)?.[1] ?? "other";
}
