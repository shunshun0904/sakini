import type { Metadata } from "next";
import Link from "next/link";
import { PATHS } from "@sakini/shared";
import { Alert } from "@/components/ui/alert";
import { ButtonLink } from "@/components/ui/button";
import { Card, PageTitle } from "@/components/ui/card";
import { requirePageAccess } from "@/lib/onboarding";

export const metadata: Metadata = { title: "ホーム" };

export default async function HomePage() {
  const { supabase, user, state } = await requirePageAccess(PATHS.home);

  const [proposals, matches] = await Promise.all([
    supabase
      .from("proposals")
      .select("id, status, expires_at, created_at", { count: "exact" })
      .eq("user_id", user.id)
      .eq("status", "pending")
      .order("created_at", { ascending: false })
      .limit(10),
    supabase.from("matches").select("id", { count: "exact", head: true }).eq("status", "active"),
  ]);

  const paused = state.profile.status === "paused";
  const name = state.profileRow.display_name ?? "あなた";

  return (
    <div className="space-y-6">
      <PageTitle title={`${name}さんのエージェント`} />

      {paused ? (
        <Alert tone="warn" title="エージェントは一時停止中です">
          再開すると、今夜から相手探しを再開します。
          <Link href={PATHS.settings} className="underline">
            設定
          </Link>
          から再開できます。
        </Alert>
      ) : (
        <Card className="border-brand/30 bg-brand-soft">
          <p className="font-bold text-brand-strong">毎晩、エージェントが相手を探しています</p>
          <p className="mt-1 text-sm">
            相性が合うと双方のエージェントが判定した相手だけを、ここでお知らせします。あなたの操作は不要です。
          </p>
        </Card>
      )}

      <div className="grid grid-cols-2 gap-3">
        <Card>
          <p className="text-sm text-muted">新着の提案</p>
          <p className="mt-1 text-3xl font-bold">{proposals.count ?? 0}</p>
        </Card>
        <Card>
          <p className="text-sm text-muted">メッセージ中</p>
          <p className="mt-1 text-3xl font-bold">{matches.count ?? 0}</p>
        </Card>
      </div>

      <section className="space-y-3">
        <h2 className="text-lg font-bold">マッチ提案</h2>
        {(proposals.data ?? []).length === 0 ? (
          <Card>
            <p className="text-sm text-muted">
              まだ提案はありません。マッチングの仕組み（毎晩の相手探しと提案）は次の段階で公開します。
            </p>
          </Card>
        ) : (
          <ul className="space-y-2">
            {(proposals.data ?? []).map((p) => (
              <li key={p.id}>
                <Card>
                  <p className="font-bold">新しい提案があります</p>
                  <p className="text-sm text-muted">
                    回答期限：
                    {new Intl.DateTimeFormat("ja-JP", {
                      dateStyle: "medium",
                      timeStyle: "short",
                      timeZone: "Asia/Tokyo",
                    }).format(new Date(p.expires_at))}
                  </p>
                </Card>
              </li>
            ))}
          </ul>
        )}
      </section>

      <div className="space-y-3">
        <ButtonLink href={PATHS.agent} variant="secondary">
          エージェントを確認する
        </ButtonLink>
        <ButtonLink href={PATHS.messages} variant="secondary">
          メッセージ
        </ButtonLink>
      </div>
    </div>
  );
}
