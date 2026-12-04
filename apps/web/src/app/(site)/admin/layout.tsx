import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { requireOperatorPage } from "@/lib/admin-page";

export const metadata: Metadata = { title: "管理画面" };

const LINKS = [
  { href: "/admin", label: "概要" },
  { href: "/admin/beta", label: "β版の達成度" },
  { href: "/admin/age-verifications", label: "年齢確認" },
  { href: "/admin/photos", label: "写真" },
  { href: "/admin/reports", label: "通報" },
  { href: "/admin/ai-reports", label: "AIの報告" },
  { href: "/admin/conversation-flags", label: "会話の不適切な内容" },
  { href: "/admin/ai-chat-flags", label: "AIとの会話の確かめ" },
  { href: "/admin/message-cautions", label: "注意のメッセージ" },
  { href: "/admin/sessions", label: "バッチと費用" },
  { href: "/admin/agents", label: "AIの様子" },
  { href: "/admin/ai-popularity", label: "AIのモテと本人のモテ" },
  { href: "/admin/bias", label: "判定の偏り" },
  { href: "/admin/feedback", label: "利用者の声" },
  { href: "/admin/campaigns", label: "広告・キャンペーン" },
  { href: "/admin/refunds", label: "返金の計算" },
  { href: "/admin/shared-accounts", label: "同じ端末・通信元" },
  { href: "/admin/areas", label: "提供エリア" },
  { href: "/admin/phase", label: "サービスの段階" },
  { href: "/admin/test-matching", label: "挙動テスト" },
  { href: "/admin/notice", label: "お知らせ" },
  { href: "/admin/audit", label: "操作の記録" },
];

export default async function AdminLayout({ children }: { children: ReactNode }) {
  await requireOperatorPage();
  // パソコンでは広く使う（data-wide。app/globals.css。設計判断 186）
  return (
    <div data-wide="" className="space-y-6">
      <div className="rounded-2xl bg-ink px-4 py-3 text-sm text-canvas">
        運営者向けの管理画面です
      </div>
      <nav className="flex flex-wrap gap-2 text-sm">
        {LINKS.map((link) => (
          <Link
            key={link.href}
            href={link.href}
            className="rounded-full border border-line bg-surface px-4 py-1.5"
          >
            {link.label}
          </Link>
        ))}
      </nav>
      {children}
    </div>
  );
}
