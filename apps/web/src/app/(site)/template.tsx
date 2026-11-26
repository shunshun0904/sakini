import type { ReactNode } from "react";
import { PageTransition } from "@/components/page-transition";

/** この下の画面を切り替えるたびに、中身をふわっと出す（components/page-transition.tsx） */
export default function Template({ children }: { children: ReactNode }) {
  return <PageTransition>{children}</PageTransition>;
}
