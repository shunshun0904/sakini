import { z } from "zod";
import {
  compatibilityPercent,
  interestLabels,
  areaWithDistance,
  prefectureName,
  proposalView,
  toReasons,
  toServicePhase,
  type Database,
  type ProposalView,
  type ServicePhase,
} from "@sakini/shared";
import { approvedPhotoUrls, firstPhotoUrls } from "./photos";
import type { AppSupabase } from "./supabase";

type ProposalRow = Database["public"]["Functions"]["list_my_proposals"]["Returns"][number];

/** 一覧の1件（Web の apps/web/src/app/(app)/proposals/page.tsx と同じ中身） */
export type ProposalItem = {
  id: string;
  name: string;
  age: number | null;
  area: string | null;
  interests: string[];
  /** あなたのAIが「相性がよさそう」と思った理由の1つ目 */
  highlight: string | null;
  /** 相性の目安（％。設計判断 90）。null なら出さない */
  compatibility: number | null;
  expiresAt: string;
  view: ProposalView;
  /** 本マッチングが成立していれば、その id（一覧から押すとやり取りを開く） */
  matchId: string | null;
  photoUrl: string | null;
};

export type ProposalList = {
  phase: ServicePhase;
  /** あなたの返事を待っている（新しいAIマッチング） */
  fresh: ProposalItem[];
  /** これまでのお相手 */
  past: ProposalItem[];
};

function toItem(row: ProposalRow, photos: Map<string, string>, now: Date): ProposalItem {
  return {
    id: row.proposal_id,
    name: row.counterpart_name ?? "お相手",
    age: row.counterpart_age ?? null,
    // 住まいと、2人とも位置情報を使っていれば距離の目安（設計判断 118）
    area: areaWithDistance(prefectureName(row.counterpart_prefecture), row.distance_band) ?? null,
    interests: interestLabels(row.counterpart_interests),
    highlight: toReasons(row.my_reasons)[0] ?? null,
    compatibility: compatibilityPercent(row.compatibility),
    expiresAt: row.expires_at,
    view: proposalView(
      {
        status: row.status,
        expiresAt: row.expires_at,
        matchId: row.match_id,
        matchStatus: row.match_status,
      },
      now,
    ),
    matchId: row.match_id ?? null,
    photoUrl: photos.get(row.counterpart_id) ?? null,
  };
}

/** AIマッチングしたお相手の一覧（新着と、これまでのお相手） */
export async function loadProposalList(
  supabase: AppSupabase,
  now: Date = new Date(),
): Promise<ProposalList> {
  const [proposals, phaseResult] = await Promise.all([
    supabase.rpc("list_my_proposals"),
    supabase.rpc("service_phase"),
  ]);
  if (proposals.error) throw proposals.error;
  const rows = proposals.data ?? [];
  const photos = await firstPhotoUrls(
    supabase,
    rows.map((p) => p.counterpart_id),
  );
  const items = rows.map((row) => toItem(row, photos, now));
  return {
    // 読めないときは、Web と同じく「正式公開」として扱う
    phase: phaseResult.error ? "live" : toServicePhase(phaseResult.data),
    fresh: items.filter((p) => p.view === "awaiting_you"),
    past: items.filter((p) => p.view !== "awaiting_you"),
  };
}

export type LogMessage = { turn: number; speaker: "a" | "b"; content: string };

/** お相手のプロフィール（Web の apps/web/src/app/(app)/proposals/[id]/page.tsx と同じ中身） */
export type ProposalDetail = {
  id: string;
  /** AIどうしの会話（AI の内容の報告に使う） */
  sessionId: string;
  counterpartId: string;
  name: string;
  age: number | null;
  area: string | null;
  /** common：あなたのAIの趣味と同じ */
  interests: { value: string; label: string; common: boolean }[];
  personaText: string | null;
  reasons: string[];
  /** 相性の目安（％。設計判断 90）。null なら出さない */
  compatibility: number | null;
  messages: LogMessage[];
  mySide: "a" | "b";
  labels: { a: string; b: string };
  view: ProposalView;
  expiresAt: string;
  matchId: string | null;
  photoUrls: string[];
  myName: string;
  myPhotoUrl: string | null;
};

const idSchema = z.uuid();

/** お相手のプロフィールを読む。見つからない（または見る権限がない）ときは null */
export async function loadProposalDetail(
  supabase: AppSupabase,
  userId: string,
  proposalId: string,
  now: Date = new Date(),
): Promise<ProposalDetail | null> {
  if (!idSchema.safeParse(proposalId).success) return null;
  const [proposalResult, counterpartResult, profileResult] = await Promise.all([
    supabase
      .from("proposals")
      .select("id, session_id, counterpart_id, status, expires_at, compatibility, distance_band")
      .eq("id", proposalId)
      .maybeSingle(),
    supabase.rpc("get_proposal_counterpart", { p_proposal_id: proposalId }),
    supabase.from("profiles").select("display_name").eq("user_id", userId).maybeSingle(),
  ]);
  if (proposalResult.error) throw proposalResult.error;
  if (counterpartResult.error) throw counterpartResult.error;
  const proposal = proposalResult.data;
  const counterpart = counterpartResult.data?.[0];
  if (!proposal || !counterpart) return null;

  const [messagesResult, judgmentResult, matchResult, personaResult, photoUrls, myPhotos] =
    await Promise.all([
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
        .from("matches")
        .select("id, status")
        .eq("session_id", proposal.session_id)
        .maybeSingle(),
      supabase
        .from("agent_personas")
        .select("style")
        .eq("user_id", userId)
        .eq("is_active", true)
        .maybeSingle(),
      approvedPhotoUrls(supabase, proposal.counterpart_id),
      firstPhotoUrls(supabase, [userId], { approvedOnly: false }),
    ]);
  if (messagesResult.error) throw messagesResult.error;

  const name = counterpart.display_name ?? "お相手";
  const matchId = matchResult.data?.id ?? null;
  const style = personaResult.data?.style as { interests?: unknown } | null | undefined;
  const myInterests = new Set(Array.isArray(style?.interests) ? (style.interests as string[]) : []);
  const interests = (counterpart.interests ?? []).flatMap((value) => {
    const label = interestLabels([value])[0];
    return label ? [{ value, label, common: myInterests.has(value) }] : [];
  });

  return {
    id: proposal.id,
    sessionId: proposal.session_id,
    counterpartId: proposal.counterpart_id,
    name,
    age: counterpart.age ?? null,
    area:
      areaWithDistance(prefectureName(counterpart.prefecture), proposal.distance_band, true) ??
      null,
    interests,
    personaText: counterpart.persona_text ?? null,
    reasons: toReasons(judgmentResult.data?.reasons),
    compatibility: compatibilityPercent(proposal.compatibility),
    messages: messagesResult.data ?? [],
    mySide: counterpart.my_side,
    labels:
      counterpart.my_side === "a"
        ? { a: "あなたのAI", b: `${name}さんのAI` }
        : { a: `${name}さんのAI`, b: "あなたのAI" },
    view: proposalView(
      {
        status: proposal.status,
        expiresAt: proposal.expires_at,
        matchId,
        matchStatus: matchResult.data?.status ?? null,
      },
      now,
    ),
    expiresAt: proposal.expires_at,
    matchId,
    photoUrls,
    myName: profileResult.data?.display_name?.trim() || "あなた",
    myPhotoUrl: myPhotos.get(userId) ?? null,
  };
}
