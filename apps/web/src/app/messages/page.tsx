import type { Metadata } from "next";
import Link from "next/link";
import { PATHS } from "@sakini/shared";
import { Card, PageTitle } from "@/components/ui/card";
import { formatDateTime } from "@/lib/format";
import { requirePageAccess } from "@/lib/onboarding";

export const metadata: Metadata = { title: "メッセージ" };

/** メッセージ一覧（設計書「画面一覧：メッセージ一覧」）：マッチした相手、最後のメッセージ、未読の数 */
export default async function MessagesPage() {
  const { supabase } = await requirePageAccess(PATHS.messages);
  const { data: matches, error } = await supabase.rpc("list_my_matches");
  if (error) throw error;

  return (
    <div className="space-y-6">
      <PageTitle
        title="メッセージ"
        lead="お互いが「会ってみたい」と答えた相手と、ここでメッセージを送り合えます。"
      />
      {(matches ?? []).length === 0 ? (
        <Card>
          <p className="text-sm text-muted">まだマッチはありません。</p>
        </Card>
      ) : (
        <ul className="divide-y divide-line rounded-[var(--radius-card)] border border-line bg-surface">
          {(matches ?? []).map((m) => (
            <li key={m.match_id}>
              <Link
                href={`${PATHS.messages}/${m.match_id}`}
                className="flex items-start justify-between gap-3 px-5 py-4"
              >
                <div className="min-w-0 space-y-1">
                  <p className="font-bold">
                    {m.counterpart_name ?? "お相手"}さん
                    {m.status !== "active" ? (
                      <span className="ml-2 text-xs font-normal text-muted">終了</span>
                    ) : null}
                  </p>
                  <p className="truncate text-sm text-muted">
                    {m.last_message ?? "マッチが成立しました。メッセージを送ってみましょう。"}
                  </p>
                </div>
                <div className="shrink-0 space-y-1 text-right">
                  <p className="text-xs text-muted">
                    {formatDateTime(m.last_message_at ?? m.created_at)}
                  </p>
                  {m.unread_count > 0 ? (
                    <span
                      className="inline-block min-w-6 rounded-full bg-brand px-2 text-center text-xs font-bold leading-6 text-white"
                      aria-label={`未読${m.unread_count}件`}
                    >
                      {m.unread_count}
                    </span>
                  ) : null}
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
