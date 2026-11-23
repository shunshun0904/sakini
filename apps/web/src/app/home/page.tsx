import type { Metadata } from "next";
import Link from "next/link";
import { PATHS, PROPOSAL_VIEW_LABELS, prefectureName, proposalView } from "@sakini/shared";
import { Alert } from "@/components/ui/alert";
import { ButtonLink } from "@/components/ui/button";
import { Card, PageTitle } from "@/components/ui/card";
import { formatDateTime } from "@/lib/format";
import { requirePageAccess } from "@/lib/onboarding";

export const metadata: Metadata = { title: "ホーム" };

export default async function HomePage() {
  const { supabase, user, state } = await requirePageAccess(PATHS.home);

  const [proposalsResult, matches] = await Promise.all([
    supabase.rpc("list_my_proposals"),
    supabase
      .from("matches")
      .select("id", { count: "exact", head: true })
      .eq("status", "active")
      .or(`user_a.eq.${user.id},user_b.eq.${user.id}`),
  ]);
  if (proposalsResult.error) throw proposalsResult.error;

  const proposals = (proposalsResult.data ?? []).map((p) => ({
    ...p,
    view: proposalView({ status: p.status, expiresAt: p.expires_at, matchId: p.match_id }),
  }));
  const fresh = proposals.filter((p) => p.view === "awaiting_you");
  const past = proposals.filter((p) => p.view !== "awaiting_you").slice(0, 10);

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
          <p className="text-sm text-muted">回答待ちの提案</p>
          <p className="mt-1 text-3xl font-bold">{fresh.length}</p>
        </Card>
        <Card>
          <p className="text-sm text-muted">メッセージ中</p>
          <p className="mt-1 text-3xl font-bold">{matches.count ?? 0}</p>
        </Card>
      </div>

      <section className="space-y-3">
        <h2 className="text-lg font-bold">マッチ提案</h2>
        {fresh.length === 0 ? (
          <Card>
            <p className="text-sm text-muted">
              いま回答を待っている提案はありません。相性が合いそうな相手が見つかると、メールとここでお知らせします。
            </p>
          </Card>
        ) : (
          <ul className="space-y-2">
            {fresh.map((p) => (
              <li key={p.proposal_id}>
                <Link href={`/proposals/${p.proposal_id}`} className="block">
                  <Card className="border-brand/40 transition-colors hover:border-brand">
                    <p className="text-xs font-bold text-brand-strong">
                      相性がよさそうな方が見つかりました
                    </p>
                    <p className="mt-1 text-lg font-bold">{p.counterpart_name ?? "お相手"}さん</p>
                    <p className="text-sm text-muted">
                      {[
                        p.counterpart_age !== null ? `${p.counterpart_age}歳` : null,
                        prefectureName(p.counterpart_prefecture),
                      ]
                        .filter(Boolean)
                        .join("・")}
                    </p>
                    <p className="mt-2 text-sm">
                      エージェント同士の会話を読んで、会ってみたいか答えてください（期限：
                      {formatDateTime(p.expires_at)}）
                    </p>
                  </Card>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      {past.length > 0 ? (
        <section className="space-y-3">
          <h2 className="text-lg font-bold">これまでの提案</h2>
          <ul className="divide-y divide-line rounded-[var(--radius-card)] border border-line bg-surface">
            {past.map((p) => (
              <li key={p.proposal_id}>
                <Link
                  href={
                    p.view === "matched" && p.match_id
                      ? `${PATHS.messages}/${p.match_id}`
                      : `/proposals/${p.proposal_id}`
                  }
                  className="flex items-center justify-between gap-3 px-5 py-3"
                >
                  <span className="font-bold">{p.counterpart_name ?? "お相手"}さん</span>
                  <span className="text-sm text-muted">{PROPOSAL_VIEW_LABELS[p.view]}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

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
