import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { PATHS, STORAGE_BUCKETS, prefectureName, proposalView } from "@sakini/shared";
import { ConversationLog, toReasons } from "@/components/conversation-log";
import { SafetyActions } from "@/components/safety-actions";
import { Alert } from "@/components/ui/alert";
import { ButtonLink } from "@/components/ui/button";
import { Card, PageTitle } from "@/components/ui/card";
import { formatDateTime } from "@/lib/format";
import { requirePageAccess } from "@/lib/onboarding";
import { RespondForm } from "./respond-form";

export const metadata: Metadata = { title: "マッチ提案" };

/** 提案詳細（設計書「画面一覧：提案詳細」）：相手の紹介、会話ログ、自分のエージェントの判定、回答 */
export default async function ProposalPage(props: PageProps<"/proposals/[id]">) {
  const { id } = await props.params;
  const { supabase } = await requirePageAccess(PATHS.home, `/proposals/${id}`);
  if (!z.uuid().safeParse(id).success) notFound();

  const [proposalResult, counterpartResult] = await Promise.all([
    supabase
      .from("proposals")
      .select("id, session_id, counterpart_id, status, expires_at")
      .eq("id", id)
      .maybeSingle(),
    supabase.rpc("get_proposal_counterpart", { p_proposal_id: id }),
  ]);
  if (proposalResult.error) throw proposalResult.error;
  if (counterpartResult.error) throw counterpartResult.error;
  const proposal = proposalResult.data;
  const counterpart = counterpartResult.data?.[0];
  if (!proposal || !counterpart) notFound();

  const [messagesResult, judgmentResult, photosResult, matchResult] = await Promise.all([
    supabase
      .from("agent_messages")
      .select("turn, speaker, content")
      .eq("session_id", proposal.session_id)
      .order("turn"),
    supabase
      .from("agent_judgments")
      .select("reasons")
      .eq("session_id", proposal.session_id)
      .eq("side", counterpart.my_side)
      .maybeSingle(),
    supabase
      .from("photos")
      .select("storage_path")
      .eq("user_id", proposal.counterpart_id)
      .eq("review_status", "approved")
      .order("sort_order")
      .limit(6),
    supabase.from("matches").select("id").eq("session_id", proposal.session_id).maybeSingle(),
  ]);
  if (messagesResult.error) throw messagesResult.error;

  const paths = (photosResult.data ?? []).map((p) => p.storage_path);
  const { data: signed } =
    paths.length > 0
      ? await supabase.storage.from(STORAGE_BUCKETS.photos).createSignedUrls(paths, 600)
      : { data: [] };
  const photoUrls = (signed ?? []).flatMap((s) => (s.signedUrl ? [s.signedUrl] : []));

  const name = counterpart.display_name ?? "お相手";
  const matchId = matchResult.data?.id ?? null;
  const view = proposalView({ status: proposal.status, expiresAt: proposal.expires_at, matchId });
  const reasons = toReasons(judgmentResult.data?.reasons);
  const labels =
    counterpart.my_side === "a"
      ? { a: "あなたのエージェント", b: `${name}さんのエージェント` }
      : { a: `${name}さんのエージェント`, b: "あなたのエージェント" };

  return (
    <div className="space-y-6">
      <PageTitle
        title="相性がよさそうな方が見つかりました"
        lead={`あなたのエージェントと${name}さんのエージェントが会話し、お互いに「相性がよさそう」と判定しました。`}
      />

      {view === "awaiting_you" ? (
        <div className="flex items-center justify-between gap-3 rounded-2xl bg-brand-soft px-4 py-3">
          <p className="text-sm">
            回答期限
            <span className="block font-bold">{formatDateTime(proposal.expires_at)}</span>
          </p>
          <div className="w-32 shrink-0">
            <ButtonLink href="#respond">回答する</ButtonLink>
          </div>
        </div>
      ) : null}

      <Card className="space-y-4">
        {photoUrls.length > 0 ? (
          <div className="-mx-1 flex snap-x gap-2 overflow-x-auto px-1 pb-1">
            {photoUrls.map((url, i) => (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                key={url}
                src={url}
                alt={`${name}さんの写真 ${i + 1}`}
                className="h-56 w-44 shrink-0 snap-start rounded-xl bg-line object-cover"
              />
            ))}
          </div>
        ) : null}
        <div>
          <p className="text-xl font-bold">{name}さん</p>
          <p className="text-sm text-muted">
            {[
              counterpart.age !== null ? `${counterpart.age}歳` : null,
              prefectureName(counterpart.prefecture),
            ]
              .filter(Boolean)
              .join("・")}
          </p>
        </div>
        {counterpart.persona_text ? (
          <div className="space-y-1">
            <p className="text-sm font-bold">エージェントによる紹介</p>
            <p className="whitespace-pre-line text-sm leading-relaxed">
              {counterpart.persona_text}
            </p>
          </div>
        ) : null}
      </Card>

      {reasons.length > 0 ? (
        <Card className="space-y-2">
          <p className="font-bold">あなたのエージェントが「相性がよさそう」と思った理由</p>
          <ul className="list-disc space-y-1 pl-5 text-sm">
            {reasons.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        </Card>
      ) : null}

      <Card className="space-y-4">
        <p className="font-bold">エージェント同士の会話</p>
        <ConversationLog
          messages={messagesResult.data ?? []}
          mySide={counterpart.my_side}
          labels={labels}
          collapseAfter={4}
        />
      </Card>

      {view === "awaiting_you" ? (
        <div id="respond" className="scroll-mt-20 space-y-2">
          <p className="text-sm text-muted">回答期限：{formatDateTime(proposal.expires_at)}</p>
          <RespondForm proposalId={proposal.id} counterpartName={name} />
        </div>
      ) : null}
      {view === "awaiting_partner" ? (
        <Alert title="「会ってみたい」と回答しました">
          {name}
          さんの回答を待っています。お互いが会ってみたいと答えたら、メールとホームでお知らせします（期限：
          {formatDateTime(proposal.expires_at)}）。
        </Alert>
      ) : null}
      {view === "matched" && matchId ? (
        <div className="space-y-3">
          <Alert tone="ok" title="マッチが成立しました">
            {name}さんも、あなたに会ってみたいと答えました。
          </Alert>
          <ButtonLink href={`${PATHS.messages}/${matchId}`}>メッセージを送る</ButtonLink>
        </div>
      ) : null}
      {view === "not_matched" ? (
        <Alert title="今回はマッチが成立しませんでした">
          エージェントが引き続き、あなたに合いそうな相手を探します。
        </Alert>
      ) : null}
      {view === "declined" ? <Alert title="この提案は見送りました" /> : null}
      {view === "expired" ? <Alert title="回答の期限が過ぎました" /> : null}

      <SafetyActions
        counterpartId={proposal.counterpart_id}
        counterpartName={name}
        {...(matchId ? { matchId } : {})}
      />

      <Link href={PATHS.home} className="inline-block text-sm underline">
        ホームへ戻る
      </Link>
    </div>
  );
}
