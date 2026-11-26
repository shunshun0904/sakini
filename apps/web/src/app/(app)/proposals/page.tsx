import type { Metadata } from "next";
import Link from "next/link";
import {
  PATHS,
  PROPOSAL_VIEW_LABELS,
  compatibilityPercent,
  areaWithDistance,
  prefectureName,
  proposalView,
  type ProposalView,
} from "@sakini/shared";
import { PhotoPlaceholder } from "@/components/avatar";
import { ProposalCard } from "@/components/proposal-card";
import { PageTitle } from "@/components/ui/card";
import { interestLabels, toReasons } from "@/lib/interests";
import { requirePageAccess } from "@/lib/onboarding";
import { firstPhotoUrls } from "@/lib/photos";
import { getServicePhase } from "@/lib/service-phase";

export const metadata: Metadata = { title: "お相手" };

const PILL: Record<ProposalView, string> = {
  awaiting_you: "bg-brand text-white",
  awaiting_partner: "bg-brand-soft text-brand-strong",
  matched: "bg-brand text-white",
  ended: "bg-canvas text-muted",
  not_matched: "bg-canvas text-muted",
  declined: "bg-canvas text-muted",
  expired: "bg-canvas text-muted",
};

/** AIマッチングしたお相手の一覧（新着と、これまでのお相手） */
export default async function ProposalsPage() {
  const { supabase } = await requirePageAccess(PATHS.proposals);
  const [{ data, error }, phase] = await Promise.all([
    supabase.rpc("list_my_proposals"),
    getServicePhase(),
  ]);
  if (error) throw error;

  const proposals = (data ?? []).map((p) => ({
    ...p,
    view: proposalView({
      status: p.status,
      expiresAt: p.expires_at,
      matchId: p.match_id,
      matchStatus: p.match_status,
    }),
  }));
  const fresh = proposals.filter((p) => p.view === "awaiting_you");
  const past = proposals.filter((p) => p.view !== "awaiting_you");
  const photos = await firstPhotoUrls(
    supabase,
    proposals.map((p) => p.counterpart_id),
  );

  return (
    <div className="space-y-8">
      <PageTitle
        title="お相手"
        lead="AIマッチングしたお相手です。お互いに「いいね」すると本マッチングです。"
      />

      {proposals.length === 0 ? (
        <p className="glass rounded-[var(--radius-card)] p-6 text-center text-sm text-muted">
          まだAIマッチングしたお相手はいません。
          {phase === "prelaunch"
            ? "β版の公開から、あなたのAIがお相手と話し始めます。"
            : "毎晩、あなたのAIがお相手と話してみます。"}
        </p>
      ) : null}

      {fresh.length > 0 ? (
        <section className="space-y-3">
          <h2 className="text-lg font-bold">新しいAIマッチング</h2>
          <ul className="space-y-5">
            {fresh.map((p, i) => (
              // カードは順に浮かび上がる
              <li
                key={p.proposal_id}
                className="animate-rise"
                style={{ animationDelay: `${Math.min(i, 5) * 90}ms` }}
              >
                <ProposalCard
                  proposalId={p.proposal_id}
                  href={`${PATHS.proposals}/${p.proposal_id}`}
                  name={p.counterpart_name ?? "お相手"}
                  age={p.counterpart_age}
                  area={areaWithDistance(prefectureName(p.counterpart_prefecture), p.distance_band)}
                  photoUrl={photos.get(p.counterpart_id)}
                  interests={interestLabels(p.counterpart_interests)}
                  highlight={toReasons(p.my_reasons)[0]}
                  expiresAt={p.expires_at}
                  compatibility={compatibilityPercent(p.compatibility)}
                />
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {past.length > 0 ? (
        <section className="space-y-3">
          <h2 className="text-lg font-bold">これまでのお相手</h2>
          <ul className="grid grid-cols-2 gap-3">
            {past.map((p, i) => {
              const name = p.counterpart_name ?? "お相手";
              const photo = photos.get(p.counterpart_id);
              return (
                <li
                  key={p.proposal_id}
                  className="animate-rise"
                  style={{ animationDelay: `${Math.min(i, 8) * 60}ms` }}
                >
                  <Link
                    href={
                      (p.view === "matched" || p.view === "ended") && p.match_id
                        ? `${PATHS.messages}/${p.match_id}`
                        : `${PATHS.proposals}/${p.proposal_id}`
                    }
                    className="glass group block overflow-hidden rounded-2xl transition-transform duration-300 hover:-translate-y-0.5 active:scale-[0.98]"
                  >
                    <div className="relative aspect-square overflow-hidden">
                      {photo ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={photo}
                          alt=""
                          className="h-full w-full object-cover transition-transform duration-700 group-hover:scale-105"
                        />
                      ) : (
                        <PhotoPlaceholder name={name} className="h-full w-full text-5xl" />
                      )}
                      <span
                        className={`absolute left-2 top-2 rounded-full px-2 py-0.5 text-[11px] font-bold ${PILL[p.view]}`}
                      >
                        {PROPOSAL_VIEW_LABELS[p.view]}
                      </span>
                    </div>
                    <p className="truncate px-3 py-2 text-sm font-bold">
                      {name}
                      {p.counterpart_age !== null ? (
                        <span className="ml-1 font-normal text-muted">{p.counterpart_age}歳</span>
                      ) : null}
                    </p>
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
