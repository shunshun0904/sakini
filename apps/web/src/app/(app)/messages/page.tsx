import type { Metadata } from "next";
import Link from "next/link";
import { PATHS } from "@sakini/shared";
import { Avatar } from "@/components/avatar";
import { PageTitle } from "@/components/ui/card";
import { formatChatListTime } from "@/lib/format";
import { requirePageAccess } from "@/lib/onboarding";
import { firstPhotoUrls } from "@/lib/photos";

export const metadata: Metadata = { title: "メッセージ" };

/** メッセージ一覧（設計書「画面一覧：メッセージ一覧」）：新しい本マッチングと、やりとり中のお相手 */
export default async function MessagesPage() {
  const { supabase } = await requirePageAccess(PATHS.messages);
  const { data, error } = await supabase.rpc("list_my_matches");
  if (error) throw error;

  const matches = data ?? [];
  const fresh = matches.filter((m) => m.status === "active" && !m.last_message_at);
  const talks = matches.filter((m) => m.last_message_at || m.status !== "active");
  const photos = await firstPhotoUrls(
    supabase,
    matches.map((m) => m.counterpart_id),
  );

  return (
    <div className="space-y-8">
      <PageTitle title="メッセージ" />

      {matches.length === 0 ? (
        <p className="rounded-[var(--radius-card)] bg-surface p-6 text-center text-sm text-muted">
          まだ本マッチングしたお相手はいません。AIマッチングしたお相手とお互いに「いいね」すると本マッチング。ここでメッセージできるようになります。
        </p>
      ) : null}

      {fresh.length > 0 ? (
        <section className="space-y-3">
          <h2 className="text-lg font-bold">新しい本マッチング</h2>
          <ul className="-mx-4 flex gap-4 overflow-x-auto px-4 pb-1">
            {fresh.map((m) => (
              <li key={m.match_id} className="shrink-0">
                <Link
                  href={`${PATHS.messages}/${m.match_id}`}
                  className="flex w-20 flex-col items-center gap-1.5 text-center"
                >
                  <Avatar
                    name={m.counterpart_name ?? "?"}
                    url={photos.get(m.counterpart_id)}
                    size={64}
                    ring
                  />
                  <span className="w-full truncate text-xs font-bold">
                    {m.counterpart_name ?? "お相手"}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {talks.length > 0 ? (
        <section className="space-y-3">
          <h2 className="text-lg font-bold">やりとり</h2>
          <ul className="divide-y divide-line overflow-hidden rounded-[var(--radius-card)] border border-line bg-surface">
            {talks.map((m) => {
              const closed = m.status !== "active";
              return (
                <li key={m.match_id}>
                  <Link
                    href={`${PATHS.messages}/${m.match_id}`}
                    className={`flex items-center gap-3 px-4 py-3 ${closed ? "opacity-60" : ""}`}
                  >
                    <Avatar name={m.counterpart_name ?? "?"} url={photos.get(m.counterpart_id)} />
                    <div className="min-w-0 flex-1">
                      <p className="font-bold">
                        {m.counterpart_name ?? "お相手"}
                        {closed ? (
                          <span className="ml-2 text-xs font-normal text-muted">終了</span>
                        ) : null}
                      </p>
                      <p
                        className={`truncate text-sm ${m.unread_count > 0 ? "font-bold text-ink" : "text-muted"}`}
                      >
                        {m.last_message ??
                          (m.last_message_at
                            ? "メッセージが届いています（有料会員で読めます）"
                            : "メッセージはありません")}
                      </p>
                    </div>
                    <div className="shrink-0 space-y-1 text-right">
                      <p className="text-xs text-muted">
                        {formatChatListTime(m.last_message_at ?? m.created_at)}
                      </p>
                      {m.unread_count > 0 ? (
                        <span
                          className="inline-block min-w-5 rounded-full bg-brand px-1.5 text-center text-[11px] font-bold leading-5 text-white"
                          aria-label={`未読${m.unread_count}件`}
                        >
                          {m.unread_count}
                        </span>
                      ) : null}
                    </div>
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
