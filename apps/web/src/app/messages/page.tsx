import type { Metadata } from "next";
import { PATHS } from "@sakini/shared";
import { Card, PageTitle } from "@/components/ui/card";
import { requirePageAccess } from "@/lib/onboarding";

export const metadata: Metadata = { title: "メッセージ" };

export default async function MessagesPage() {
  const { supabase } = await requirePageAccess(PATHS.messages);
  const { data: matches, error } = await supabase
    .from("matches")
    .select("id, status, created_at")
    .order("created_at", { ascending: false });
  if (error) throw error;

  return (
    <div className="space-y-6">
      <PageTitle
        title="メッセージ"
        lead="お互いが「会ってみたい」と答えると、ここでメッセージを送り合えます。"
      />
      {(matches ?? []).length === 0 ? (
        <Card>
          <p className="text-sm text-muted">まだマッチはありません。</p>
        </Card>
      ) : (
        <ul className="space-y-2">
          {(matches ?? []).map((m) => (
            <li key={m.id}>
              <Card>
                <p className="font-bold">マッチ</p>
                <p className="text-sm text-muted">
                  {m.status === "active" ? "メッセージできます" : "終了しました"}
                </p>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
