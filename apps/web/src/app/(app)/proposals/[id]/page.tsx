import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ViewTransition } from "react";
import { z } from "zod";
import {
  AI_CHAT_TEXT,
  COMPATIBILITY_TEXT,
  COUNTERPART_PROFILE_TEXT,
  PATHS,
  TALK_TEXT,
  compatibilityPercent,
  areaWithDistance,
  formatJstMoment,
  likesOpen,
  marriageIntentLabel,
  prefectureName,
  priorityLabels,
  proposalView,
  talkNextNote,
  talkStatus,
  truncateAiReportExcerpt,
} from "@sakini/shared";
import { AgentAvatar } from "@/components/agent-avatar";
import { AiChatTurnList } from "@/components/ai-chat-turns";
import { AiReport } from "@/components/ai-report";
import { PhotoPlaceholder } from "@/components/avatar";
import { CompatibilityBadge } from "@/components/compatibility-badge";
import { ConversationLog } from "@/components/conversation-log";
import { CheckIcon, ChevronLeftIcon, HeartIcon, SparkleIcon } from "@/components/icons";
import { LiveDot } from "@/components/live-dot";
import { PhotoGallery } from "@/components/photo-gallery";
import { RefreshAt } from "@/components/refresh-at";
import { SafetyActions } from "@/components/safety-actions";
import { Alert } from "@/components/ui/alert";
import { ButtonLink } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { loadAiChat } from "@/lib/ai-chat";
import { interestLabels, toReasons } from "@/lib/interests";
import { VoiceRequestAction } from "@/components/voice-request";
import { requirePageAccess } from "@/lib/onboarding";
import { approvedPhotoUrls, avatarPhotoUrls } from "@/lib/photos";
import { proposalPhotoName } from "@/lib/proposal-photo-name";
import { AiChatTalk } from "./ai-chat-talk";
import { RespondActions } from "./respond-actions";

export const metadata: Metadata = { title: "お相手のプロフィール" };

/**
 * お相手のプロフィール（設計書「画面一覧：提案詳細」）。
 * 写真・自己紹介・AIどうしの会話を見て、いいね／見送るを選ぶ。AIどうしは数日かけて話し、発言は見える時刻から
 * 1日目・2日目…と届く。いいねは受け付け始める時刻（2日目の朝）から、見送りはいつでも。会話が終わったら
 * 「AIの感想」（あなたの AI の感想と相性の目安）を出す（設計判断 197）。
 * 返事をする前に、お相手の AI と話せる（AIとの会話。設計判断 190）。お相手が自分の AI と話した会話も、ここで読む
 */
export default async function ProposalPage(props: PageProps<"/proposals/[id]">) {
  const { id } = await props.params;
  const { supabase, user, state } = await requirePageAccess(PATHS.proposals, `/proposals/${id}`);
  if (!z.uuid().safeParse(id).success) notFound();

  const [proposalResult, counterpartResult] = await Promise.all([
    supabase
      .from("proposals")
      .select(
        "id, session_id, counterpart_id, status, expires_at, compatibility, distance_band, opens_at, likes_from, talk_ends_at",
      )
      .eq("id", id)
      .maybeSingle(),
    supabase.rpc("get_proposal_counterpart", { p_proposal_id: id }),
  ]);
  if (proposalResult.error) throw proposalResult.error;
  if (counterpartResult.error) throw counterpartResult.error;
  const proposal = proposalResult.data;
  const counterpart = counterpartResult.data?.[0];
  if (!proposal || !counterpart) notFound();

  const [
    messagesResult,
    judgmentResult,
    matchResult,
    myPersonaResult,
    photoUrls,
    myPhotos,
    aiChat,
    voiceResult,
  ] = await Promise.all([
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
      .eq("user_id", user.id)
      .eq("is_active", true)
      .maybeSingle(),
    approvedPhotoUrls(supabase, proposal.counterpart_id),
    avatarPhotoUrls(supabase, [user.id], { approvedOnly: false }),
    // AIとの会話（設計判断 190）。読めなくても、ほかの内容は出す（ログにはエラーの番号だけを残す）
    loadAiChat(supabase, user.id, proposal.id).catch((error: unknown) => {
      console.error("[proposal] ai-chat load failed", (error as { code?: string })?.code);
      return null;
    }),
    // 「私らしくない」で、もう希望を残した発言（設計判断 251。読めなくても、この画面は出す）
    supabase.from("voice_requests").select("turn").eq("session_id", proposal.session_id),
  ]);
  if (messagesResult.error) throw messagesResult.error;

  const name = counterpart.display_name ?? "お相手";
  const myName = state.profileRow.display_name ?? "あなた";
  const matchId = matchResult.data?.id ?? null;
  const now = new Date();
  // AI どうしの数晩の会話の状態（前の流れ・途中・終わり。設計判断 197）
  const talk = talkStatus({ opensAt: proposal.opens_at, talkEndsAt: proposal.talk_ends_at }, now);
  const view = proposalView(
    {
      status: proposal.status,
      expiresAt: proposal.expires_at,
      matchId,
      matchStatus: matchResult.data?.status ?? null,
      talking: talk === "talking",
    },
    now,
  );
  const messages = messagesResult.data ?? [];
  const voiced = new Set((voiceResult.data ?? []).map((row) => row.turn));
  // 見えている所まで何日目か・全部で何日話すか（前の流れは出さない）
  const talkDay = messages.reduce((max, m) => Math.max(max, m.day), 0) || null;
  const talkDays = counterpart.talk_days ?? null;
  // AIの感想（あなたの AI の判定の理由と、相性の目安）は会話が終わってから（判定は RLS でも見せない）
  const reasons = talk === "talking" ? [] : toReasons(judgmentResult.data?.reasons);
  const compatibility = talk === "talking" ? null : compatibilityPercent(proposal.compatibility);
  const canLikeNow = likesOpen(proposal.likes_from, now);
  // 関係が終わったお相手（住まいが返らない）には、距離の目安も出さない（設計判断 236）
  const area = counterpart.prefecture
    ? areaWithDistance(prefectureName(counterpart.prefecture), proposal.distance_band, true)
    : undefined;
  const myStyle = myPersonaResult.data?.style as
    ({ interests?: unknown } & Record<string, unknown>) | null | undefined;
  const myInterests = new Set(
    Array.isArray(myStyle?.interests) ? (myStyle.interests as string[]) : [],
  );
  const interests = (counterpart.interests ?? []).map((value) => ({
    value,
    label: interestLabels([value])[0],
    common: myInterests.has(value),
  }));
  const priorities = priorityLabels(counterpart.priorities);
  const marriageIntent = marriageIntentLabel(counterpart.marriage_intent);
  const labels =
    counterpart.my_side === "a"
      ? { a: "あなたのAI", b: `${name}さんのAI` }
      : { a: `${name}さんのAI`, b: "あなたのAI" };

  return (
    <div className={`space-y-5 ${view === "awaiting_you" ? "pb-24" : ""}`}>
      <Link
        href={PATHS.proposals}
        className="-ml-1 inline-flex items-center gap-0.5 text-sm font-bold text-muted"
      >
        <ChevronLeftIcon width={18} height={18} />
        お相手
      </Link>

      {photoUrls.length > 0 ? (
        <PhotoGallery
          name={name}
          urls={photoUrls}
          transitionName={proposalPhotoName(proposal.id)}
        />
      ) : (
        <ViewTransition name={proposalPhotoName(proposal.id)} share="morph" default="none">
          <PhotoPlaceholder
            name={name}
            note={counterpart.prefecture !== null}
            className="aspect-[4/3] w-full rounded-[var(--radius-card)]"
          />
        </ViewTransition>
      )}

      <section className="space-y-2">
        {/* 相性の目安は、下の「AIの感想」に、意味の説明と一緒に出す */}
        <span className="glass ai-ring inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-bold text-brand-strong">
          <SparkleIcon width={13} height={13} />
          AIマッチング
        </span>
        <h1 className="text-2xl font-extrabold leading-tight">
          {name}
          {counterpart.age !== null ? (
            <span className="ml-2 text-lg font-bold">{counterpart.age}歳</span>
          ) : null}
        </h1>
        {/* 住まいと、2人とも位置情報を使っていれば距離の目安（設計判断 118） */}
        {area ? <p className="text-sm text-muted">{area}</p> : null}
        {interests.length > 0 ? (
          <ul className="flex flex-wrap gap-1.5 pt-1" aria-label="趣味">
            {interests
              .filter((i) => i.label)
              .map((i) => (
                <li
                  key={i.value}
                  className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-bold ${
                    i.common
                      ? "bg-[linear-gradient(110deg,var(--color-brand),var(--color-brand-2))] text-white"
                      : "bg-brand-soft text-brand-strong"
                  }`}
                >
                  {i.common ? <CheckIcon width={12} height={12} /> : null}
                  {i.label}
                  {i.common ? <span className="sr-only">（共通）</span> : null}
                </li>
              ))}
          </ul>
        ) : null}
        {/* さがすの一覧と同じ項目（設計判断 243） */}
        {priorities.length > 0 || marriageIntent ? (
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 pt-1 text-sm">
            {priorities.length > 0 ? (
              <>
                <dt className="text-muted">{COUNTERPART_PROFILE_TEXT.priorities}</dt>
                <dd>{priorities.join("・")}</dd>
              </>
            ) : null}
            {marriageIntent ? (
              <>
                <dt className="text-muted">{COUNTERPART_PROFILE_TEXT.marriage}</dt>
                <dd>{marriageIntent}</dd>
              </>
            ) : null}
          </dl>
        ) : null}
      </section>

      {/* AI どうしが話している途中（設計判断 197）。返事をしたあとも、会話は続く */}
      {talk === "talking" && (view === "awaiting_you" || view === "awaiting_partner") ? (
        <div role="status" className="glass ai-ring space-y-1 rounded-2xl px-4 py-3 text-sm">
          <p className="flex items-center gap-2 font-bold">
            <LiveDot />
            {TALK_TEXT.progress(talkDay, talkDays)}
          </p>
          <p>
            {TALK_TEXT.schedule}
            {view === "awaiting_you"
              ? canLikeNow || !proposal.likes_from
                ? TALK_TEXT.likesOpenDuringTalk
                : `${TALK_TEXT.likesFrom(proposal.likes_from)}${TALK_TEXT.declineAnytime}`
              : null}
            {TALK_TEXT.impressionLater}
          </p>
        </div>
      ) : null}
      {talk === "ended" && view === "awaiting_you" ? (
        <Alert title={TALK_TEXT.ended}>
          {reasons.length > 0 || compatibility !== null
            ? "会話の全体と「AIの感想」を読んで、本マッチングするか決めましょう。"
            : "会話の全体を読んで、本マッチングするか決めましょう。"}
        </Alert>
      ) : null}

      {view === "awaiting_partner" ? (
        <div role="status" className="glass flex animate-pop gap-3 rounded-2xl px-4 py-3 text-sm">
          <span
            aria-hidden="true"
            className="flex size-10 shrink-0 animate-heartbeat items-center justify-center rounded-full bg-heart text-white shadow-[0_6px_20px_-6px_var(--color-heart)]"
          >
            <HeartIcon filled width={20} height={20} />
          </span>
          <div>
            <p className="font-bold">いいねしました！</p>
            <p className="mt-1">
              {talk === "talking"
                ? TALK_TEXT.likedDuringTalk(name)
                : `${name}さんの返事を待っています。お互いに「いいね」したら本マッチング。メールとアプリでお知らせします（期限：${formatJstMoment(proposal.expires_at)}）。`}
            </p>
          </div>
        </div>
      ) : null}
      {view === "matched" && matchId ? (
        <div className="space-y-3">
          <Alert tone="ok" title="本マッチングしました！">
            {name}さんも、あなたに「いいね」しました。
          </Alert>
          <ButtonLink href={`${PATHS.messages}/${matchId}`}>メッセージを送る</ButtonLink>
        </div>
      ) : null}
      {view === "not_matched" ? (
        <Alert title="今回は本マッチングしませんでした">
          あなたのAIが、また新しいお相手と話してみます。
        </Alert>
      ) : null}
      {view === "ended" ? <Alert title="この本マッチングは終了しました" /> : null}
      {view === "declined" ? <Alert title="このお相手は見送りました" /> : null}
      {view === "expired" ? <Alert title="回答の期限が過ぎました" /> : null}

      {/* AIの感想：会話が終わってから、あなたの AI の感想と相性の目安を出す（設計判断 197）。
          会話のあとの判定で AIマッチングを止めないので、合わないところを挙げることもある（印は付けない） */}
      {reasons.length > 0 || compatibility !== null ? (
        <Card className="ai-ring space-y-3 bg-[linear-gradient(135deg,color-mix(in_srgb,var(--color-glow-1)_12%,transparent),color-mix(in_srgb,var(--color-glow-3)_10%,transparent))]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="flex items-center gap-1.5 font-bold text-brand-strong">
              {/* あなたのAIのアバター（設計判断 201）。まだ作っていなければ、今までの光の印 */}
              {myStyle ? (
                <AgentAvatar seed={user.id} style={myStyle} size={30} />
              ) : (
                <SparkleIcon width={18} height={18} className="animate-sparkle" />
              )}
              {TALK_TEXT.impressionTitle}
            </h2>
            {compatibility !== null ? <CompatibilityBadge percent={compatibility} /> : null}
          </div>
          <p className="text-xs text-muted">
            {TALK_TEXT.impressionLead}
            {compatibility !== null ? `相性の％は、${COMPATIBILITY_TEXT.note}` : null}
          </p>
          {reasons.length > 0 ? (
            <ul className="space-y-2.5 text-sm">
              {reasons.map((r, i) => (
                <li
                  key={r}
                  className="flex animate-rise gap-2.5"
                  style={{ animationDelay: `${150 + i * 120}ms` }}
                >
                  <span
                    aria-hidden="true"
                    className="mt-2 size-2 shrink-0 rounded-full bg-[linear-gradient(135deg,var(--color-brand),var(--color-brand-2))]"
                  />
                  {r}
                </li>
              ))}
            </ul>
          ) : null}
        </Card>
      ) : null}

      {counterpart.persona_text ? (
        <Card className="space-y-2">
          <h2 className="font-bold">自己紹介</h2>
          <p className="whitespace-pre-line text-sm leading-relaxed">{counterpart.persona_text}</p>
          <p className="text-xs text-muted">質問票の回答をもとに、AIがまとめました。</p>
          <AiReport
            target={{
              source: "profile",
              sessionId: proposal.session_id,
              excerpt: truncateAiReportExcerpt(counterpart.persona_text),
            }}
          />
        </Card>
      ) : null}

      <Card className="space-y-4">
        <h2 className="font-bold">AIどうしの会話</h2>
        {/* 数晩の会話は日ごとに区切り、畳まない（新しい日の発言を読みに来るため）。前の流れは今のまま畳む */}
        <ConversationLog
          messages={messages}
          mySide={counterpart.my_side}
          labels={labels}
          collapseAfter={talk === "legacy" ? 4 : undefined}
          byDay={talk !== "legacy"}
          more={talk === "talking" ? talkNextNote(counterpart.talk_next_at, now) : undefined}
          myAvatar={myStyle ? <AgentAvatar seed={user.id} style={myStyle} size={22} /> : undefined}
          myAction={(m) => (
            <VoiceRequestAction
              sessionId={proposal.session_id}
              turn={m.turn}
              content={m.content}
              saved={voiced.has(m.turn)}
            />
          )}
          animated
        />
        {/* 開いたまま待っていれば、次の発言が届いたときに読み直す（設計判断 242） */}
        {talk === "talking" && counterpart.talk_next_at ? (
          <RefreshAt at={counterpart.talk_next_at} />
        ) : null}
        <AiReport target={{ source: "conversation", sessionId: proposal.session_id }} />
      </Card>

      {/* 運営が止めているときは話す欄を出さない。話せなくなっても、話した会話は読める。
          いいね・見送るを返したら（提案の状態が変わったら）、話せるかを読み直した値から作り直す
          （router.refresh では、話す欄の中の状態が前のまま残るため） */}
      {aiChat?.talk.enabled && (aiChat.talk.available || aiChat.talk.turns.length > 0) ? (
        <AiChatTalk
          key={proposal.status}
          proposalId={proposal.id}
          counterpartName={name}
          initial={aiChat.talk}
        />
      ) : null}

      {aiChat && aiChat.received.length > 0 ? (
        <Card className="space-y-4">
          <div className="space-y-2">
            <h2 className="font-bold">{AI_CHAT_TEXT.receivedTitle(name)}</h2>
            <p className="text-sm leading-relaxed text-muted">{AI_CHAT_TEXT.receivedLead(name)}</p>
          </div>
          <AiChatTurnList
            turns={aiChat.received}
            questionLabel={AI_CHAT_TEXT.counterpart(name)}
            answerLabel={AI_CHAT_TEXT.myAi}
            mine="answer"
            label={AI_CHAT_TEXT.receivedTitle(name)}
          />
          <p className="text-xs text-muted">{AI_CHAT_TEXT.receivedReport}</p>
        </Card>
      ) : null}

      <SafetyActions
        counterpartId={proposal.counterpart_id}
        counterpartName={name}
        {...(matchId ? { matchId } : {})}
      />

      {view === "awaiting_you" ? (
        <RespondActions
          proposalId={proposal.id}
          counterpartName={name}
          counterpartPhotoUrl={photoUrls[0]}
          myName={myName}
          myPhotoUrl={myPhotos.get(user.id)}
          talk={talk}
          likesFrom={proposal.likes_from}
          expiresAt={proposal.expires_at}
          renderedAt={now.toISOString()}
        />
      ) : null}
    </div>
  );
}
