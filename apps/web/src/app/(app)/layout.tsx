import type { ReactNode } from "react";
import { AppHeader } from "@/components/site-chrome";
import { TabBar } from "@/components/tab-bar";

/** アプリの画面（ホーム・お相手・メッセージ・マイページ）。下部にタブを出す */
export default function AppLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <AppHeader />
      <main className="mx-auto w-full max-w-md px-4 pb-28 pt-5">{children}</main>
      <TabBar />
    </>
  );
}
