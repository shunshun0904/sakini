import { z } from "zod";
import {
  compatibilityPercent,
  interestLabels,
  areaWithDistance,
  marriageIntentLabel,
  priorityLabels,
  prefectureName,
  proposalNote,
  proposalSection,
  proposalView,
  talkNextNote,
  talkStatus,
  toReasons,
  toServicePhase,
  toTalkStatus,
  type Database,
  type ProposalSection,
  type ProposalView,
  type ServicePhase,
  type TalkStatus,
} from "@sakini/shared";
import { myAvatar, type MyAvatar } from "./agent";
import { approvedPhotoUrls, avatarPhotoUrls, firstPhotoUrls } from "./photos";
import type { AppSupabase } from "./supabase";

type ProposalRow = Database["public"]["Functions"]["list_my_proposals"]["Returns"][number];

/** 一覧の1件（Web の apps/web/src/app/(app)/proposals/page.tsx と同じ中身） */
export type ProposalItem = {
  id: string;
  name: string;
  age: number | null;
  area: string | null;
  interests: string[];
  /**
   * あなたのAIの判定の理由の1つ目（前の流れは会話から。数晩の会話は、会話が終わってからの「AIの感想」。
   * 設計判断 197）
   */
  highlight: string | null;
  /** 相性の目安（％。設計判断 90）。null なら出さない（数晩の会話は、会話が終わってから） */
  compatibility: number | null;
  expiresAt: string;
  view: ProposalView;
  /** AI どうしの数晩の会話の状態（前の流れ・途中・終わり。設計判断 197） */
  talk: TalkStatus;
  /** 会話の途中なら、見えている所まで何日目か・全部で何日話すか・続きの届くころ。途中でなければ null */
  talking: { day: number | null; days: number | null; next: string } | null;
  /** 一覧の区分（返事を待っている・AI どうしが話している・お相手の返事待ち・これまで） */
  section: ProposalSection;
  /** カードの下の一言（回答期限・いいねを受け付け始める時刻・返事待ちなど。Web と同じ） */
  note: string;
  /** 本マッチングが成立していれば、その id（一覧から押すとやり取りを開く） */
  matchId: string | null;
  photoUrl: string | null;
};

export type ProposalList = {
  phase: ServicePhase;
  /** 毎晩の自動のAIマッチングを使っているか（お相手がまだいないときの案内に使う。設計判断 197） */
  autoMatching: boolean;
  /** 会話が終わって、あなたの返事を待っている（前の流れは、AIマッチングしてすぐ） */
  waiting: ProposalItem[];
  /** AI どうしが話している途中（返事の前も、いいねしたあとも。会話の続きを読みに来るため） */
  talking: ProposalItem[];
  /** 会話が終わって、いいねしたお相手の返事を待っている（設計判断 244） */
  liked: ProposalItem[];
  /** これまでのお相手（本マッチング・見送り・期限切れなど） */
  past: ProposalItem[];
};

function toItem(row: ProposalRow, photos: Map<string, string>, now: Date): ProposalItem {
  // 会話の途中は、期限の見込みを過ぎていても期限切れにしない（DB も止めない。設計判断 197）
  const talk = toTalkStatus(row.talk_status);
  const view = proposalView(
    {
      status: row.status,
      expiresAt: row.expires_at,
      matchId: row.match_id,
      matchStatus: row.match_status,
      talking: talk === "talking",
    },
    now,
  );
  return {
    id: row.proposal_id,
    name: row.counterpart_name ?? "お相手",
    age: row.counterpart_age ?? null,
    // 住まいと、2人とも位置情報を使っていれば距離の目安（設計判断 118）
    area: areaWithDistance(prefectureName(row.counterpart_prefecture), row.distance_band) ?? null,
    interests: interestLabels(row.counterpart_interests),
    // 判定の理由と相性の目安は、DB が会話の終わりまで返さない（list_my_proposals）
    highlight: toReasons(row.my_reasons)[0] ?? null,
    compatibility: compatibilityPercent(row.compatibility),
    expiresAt: row.expires_at,
    view,
    talk,
    talking:
      talk === "talking"
        ? {
            day: row.talk_day ?? null,
            days: row.talk_days ?? null,
            next: talkNextNote(row.talk_next_at, now),
          }
        : null,
    section: proposalSection(view, talk),
    note: proposalNote({ view, talk, likesFrom: row.likes_from, expiresAt: row.expires_at }, now),
    matchId: row.match_id ?? null,
    photoUrl: photos.get(row.counterpart_id) ?? null,
  };
}

/**
 * AIマッチングしたお相手の一覧（返事を待っている・AI どうしが話している途中・お相手の返事待ち・
 * これまでのお相手。設計判断 197・244）
 */
export async function loadProposalList(
  supabase: AppSupabase,
  userId: string,
  now: Date = new Date(),
): Promise<ProposalList> {
  const [proposals, phaseResult, profileResult] = await Promise.all([
    supabase.rpc("list_my_proposals"),
    supabase.rpc("service_phase"),
    supabase.from("profiles").select("auto_matching").eq("user_id", userId).maybeSingle(),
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
    // 読めないとき（列を足す前のサーバーなど）は、既定のオンとして扱う
    autoMatching: profileResult.data?.auto_matching !== false,
    waiting: items.filter((p) => p.section === "waiting"),
    talking: items.filter((p) => p.section === "talking"),
    liked: items.filter((p) => p.section === "liked"),
    past: items.filter((p) => p.section === "past"),
  };
}

/** 会話の1発言。day は何日目か（数晩の会話。前の流れは 1 か null。設計判断 197） */
export type LogMessage = {
  turn: number;
  speaker: "a" | "b";
  content: string;
  day?: number | null;
};

/**
 * お相手のプロフィール（Web の apps/web/src/app/(app)/proposals/[id]/page.tsx と同じ中身）。
 * 判定の理由（AIの感想）と相性の目安は、数晩の会話が終わってから（設計判断 197）
 */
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
  /** 大切にしていること・結婚についての考え（関係が終わって見えないときは空。設計判断 243） */
  priorities: string[];
  marriageIntent: string | null;
  personaText: string | null;
  reasons: string[];
  /** 相性の目安（％。設計判断 90）。null なら出さない */
  compatibility: number | null;
  messages: LogMessage[];
  /** 「私らしくない」で、もう希望を残した発言の番号（設計判断 251） */
  voicedTurns: number[];
  mySide: "a" | "b";
  labels: { a: string; b: string };
  view: ProposalView;
  /** AI どうしの数晩の会話の状態（前の流れ・途中・終わり。設計判断 197） */
  talk: TalkStatus;
  /** いいねを受け付け始める時刻（数晩の会話は2晩目の朝から。前の流れは null で、いつでも） */
  likesFrom: string | null;
  /** 見えている所まで何日目か・全部で何日話すか（前の流れは null） */
  talkDay: number | null;
  talkDays: number | null;
  /** 会話の途中なら、次の発言が見える時刻（その日の分が終わっていれば null。設計判断 242） */
  talkNextAt: string | null;
  expiresAt: string;
  matchId: string | null;
  photoUrls: string[];
  myName: string;
  myPhotoUrl: string | null;
  /**
   * あなたのAIのアバター（AIの感想の見出しと、会話のあなたのAIの名前の横。Web と同じ。設計判断 201）。
   * まだ作っていない・読めないときは null
   */
  myAvatar: MyAvatar | null;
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
      .select(
        "id, session_id, counterpart_id, status, expires_at, compatibility, distance_band, opens_at, likes_from, talk_ends_at",
      )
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

  const [messagesResult, judgmentResult, matchResult, personaResult, photoUrls, myPhotos, voice] =
    await Promise.all([
      // 本人に見えるのは、見える時刻を過ぎた発言だけ（RLS。設計判断 197）
      supabase
        .from("agent_messages")
        .select("turn, speaker, content, day")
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
      avatarPhotoUrls(supabase, [userId], { approvedOnly: false }),
      supabase.from("voice_requests").select("turn").eq("session_id", proposal.session_id),
    ]);
  if (messagesResult.error) throw messagesResult.error;

  const name = counterpart.display_name ?? "お相手";
  const matchId = matchResult.data?.id ?? null;
  // AI どうしの数晩の会話の状態（前の流れ・途中・終わり。設計判断 197）
  const talk = talkStatus({ opensAt: proposal.opens_at, talkEndsAt: proposal.talk_ends_at }, now);
  const messages = messagesResult.data ?? [];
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
    // 関係が終わったお相手（住まいが返らない）には、距離の目安も出さない（設計判断 236）
    area: counterpart.prefecture
      ? (areaWithDistance(prefectureName(counterpart.prefecture), proposal.distance_band, true) ??
        null)
      : null,
    interests,
    priorities: priorityLabels(counterpart.priorities),
    marriageIntent: marriageIntentLabel(counterpart.marriage_intent),
    personaText: counterpart.persona_text ?? null,
    // AIの感想（あなたの AI の判定の理由と、相性の目安）は、会話が終わってから
    reasons: talk === "talking" ? [] : toReasons(judgmentResult.data?.reasons),
    compatibility: talk === "talking" ? null : compatibilityPercent(proposal.compatibility),
    messages,
    voicedTurns: (voice.data ?? []).map((row) => row.turn),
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
        talking: talk === "talking",
      },
      now,
    ),
    talk,
    likesFrom: proposal.likes_from ?? null,
    // 見えている所まで何日目か（前の流れは出さない）
    talkDay:
      talk === "legacy" ? null : messages.reduce((max, m) => Math.max(max, m.day ?? 0), 0) || null,
    talkDays: talk === "legacy" ? null : (counterpart.talk_days ?? null),
    talkNextAt: talk === "talking" ? (counterpart.talk_next_at ?? null) : null,
    expiresAt: proposal.expires_at,
    matchId,
    photoUrls,
    myName: profileResult.data?.display_name?.trim() || "あなた",
    myPhotoUrl: myPhotos.get(userId) ?? null,
    myAvatar: myAvatar(userId, personaResult.error ? null : personaResult.data?.style),
  };
}
