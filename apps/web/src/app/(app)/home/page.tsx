import type { Metadata } from "next";
import Link from "next/link";
import {
  CONVERSATION_COUNT_TEXT,
  LIKENESS_REVIEW,
  OUTSIDE_AREA_TEXT,
  PATHS,
  PENDING_LIMIT_TEXT,
  PRELAUNCH_INVITE_LEAD,
  QUESTIONNAIRE_REVIEW_TEXT,
  betaLaunchAreaNote,
  compatibilityPercent,
  greetingFor,
  areaWithDistance,
  isInBetaLaunchArea,
  isOutsideServiceArea,
  outsideAreaNote,
  pendingLimitReached,
  prefectureName,
  proposalView,
  referralRewardKind,
  shouldSuggestQuestionnaireReview,
} from "@sakini/shared";
import { AiOrb } from "@/components/ai-orb";
import { LocationAutoRefresh } from "@/components/location-auto-refresh";
import { LoginBonus } from "@/components/login-bonus";
import { PhaseBadge } from "@/components/phase-badge";
import { Avatar, NewMatchAvatar } from "@/components/avatar";
import { ChatIcon, ChevronRightIcon } from "@/components/icons";
import { InviteCard } from "@/components/invite-card";
import { ProfileCompletenessNudge } from "@/components/profile-completeness";
import { ProposalCard } from "@/components/proposal-card";
import { Alert } from "@/components/ui/alert";
import { formatChatListTime, formatDate } from "@/lib/format";
import { interestLabels, toReasons } from "@/lib/interests";
import { requirePageAccess } from "@/lib/onboarding";
import { NO_AI_MATCH_DAYS, shouldSuggestWiderArea } from "@/lib/partner-area-nudge";
import { firstPhotoUrls } from "@/lib/photos";
import { loadProfileCompleteness } from "@/lib/profile-completeness";
import { loadReferralSummary } from "@/lib/referral-rewards";
import { getServiceArea } from "@/lib/service-area";
import { getServicePhase } from "@/lib/service-phase";

export const metadata: Metadata = { title: "ホーム" };

export default async function HomePage() {
  const { supabase, user, state } = await requirePageAccess(PATHS.home);

  const [
    proposalsResult,
    matchesResult,
    completeness,
    partnerAreaResult,
    likenessResult,
    serviceArea,
    phase,
    locationResult,
    limitsResult,
    conversationResult,
  ] = await Promise.all([
    supabase.rpc("list_my_proposals"),
    supabase.rpc("list_my_matches"),
    loadProfileCompleteness(supabase, user.id),
    supabase
      .from("questionnaire_answers")
      .select("answer, updated_at")
      .eq("user_id", user.id)
      .eq("question_id", "partner_prefectures")
      .maybeSingle(),
    supabase.rpc("my_recent_likeness_ratings", { p_limit: LIKENESS_REVIEW.recent }),
    getServiceArea(),
    getServicePhase(),
    // 位置情報を使っているか（最後に更新した日時だけ読める。設計判断 118）
    supabase.from("user_locations").select("updated_at").eq("user_id", user.id).maybeSingle(),
    // 返事待ちの上限（設計判断 124。読めなくてもホームは出す）
    supabase
      .from("plan_limits")
      .select("max_pending_proposals")
      .eq("plan", state.profileRow.plan)
      .maybeSingle(),
    // これまでにあなたのAIが話したお相手の人数（設計判断 126。読めなくてもホームは出す）
    supabase.rpc("my_conversation_count"),
  ]);
  if (proposalsResult.error) throw proposalsResult.error;
  if (matchesResult.error) throw matchesResult.error;

  const fresh = (proposalsResult.data ?? []).filter(
    (p) =>
      proposalView({
        status: p.status,
        expiresAt: p.expires_at,
        matchId: p.match_id,
        matchStatus: p.match_status,
      }) === "awaiting_you",
  );
  const matches = matchesResult.data ?? [];
  const newMatches = matches.filter((m) => m.status === "active" && !m.last_message_at);
  const talks = matches.filter((m) => m.last_message_at).slice(0, 3);
  const photos = await firstPhotoUrls(supabase, [
    ...fresh.map((p) => p.counterpart_id),
    ...matches.map((m) => m.counterpart_id),
  ]);

  const paused = state.profile.status === "paused";
  const name = state.profileRow.display_name ?? "あなた";
  const conversations = conversationResult.error ? null : (conversationResult.data ?? 0);
  // 事前登録の間は、AIマッチングはまだ始まらない（β版の公開から）
  const prelaunch = phase === "prelaunch";
  // 提供エリアの外の人（事前登録の間に全国で登録し、β版を首都圏から始めたときなど）は、その地域で始めるまで
  // AIマッチングの対象にならないので、準備中と伝える（設計判断 144）
  const outsideArea = !prelaunch && isOutsideServiceArea(state.profile.prefecture, serviceArea);
  // 事前登録の間と提供エリアの外の人には、友だちの招待をホームに出す（設計判断 143・144。読めなければ出さない）
  const referral =
    prelaunch || outsideArea
      ? await loadReferralSummary(supabase, user.id).catch((error: unknown) => {
          console.error("[home] failed to load the referral summary", error);
          return null;
        })
      : null;
  // 返事待ちが上限に達したら、毎晩のAIの会話を止めているので案内する（設計判断 124）
  const pendingLimit = limitsResult.data?.max_pending_proposals ?? null;
  const atPendingLimit =
    !prelaunch &&
    !outsideArea &&
    !paused &&
    pendingLimit !== null &&
    pendingLimitReached(fresh.length, pendingLimit);

  // しばらくAIマッチングがない人には、お相手の地域を広げる案内を出す
  const partnerArea = partnerAreaResult.data?.answer;
  const suggestWiderArea =
    !prelaunch &&
    !outsideArea &&
    !paused &&
    fresh.length === 0 &&
    shouldSuggestWiderArea({
      now: new Date(),
      eligibleSince: [
        state.profileRow.age_verified_at,
        state.profileRow.questionnaire_completed_at,
      ],
      aiMatchedAt: (proposalsResult.data ?? []).map((p) => p.created_at),
      partnerPrefectures: Array.isArray(partnerArea) ? (partnerArea as string[]) : [],
      partnerAreaSavedAt: partnerAreaResult.data?.updated_at ?? null,
      serviceArea,
    });

  const invite = referral ? (
    <InviteCard
      summary={referral}
      myKind={referralRewardKind(state.profileRow.gender)}
      aiBonusUntilLabel={referral.aiBonusUntil ? formatDate(referral.aiBonusUntil) : null}
      phase={phase}
      lead={PRELAUNCH_INVITE_LEAD}
    />
  ) : null;

  // 本人らしさの評価が低い人には、質問票の見直しを勧める（設計判断 92。読めなくてもホームは出す）
  const suggestReview =
    !prelaunch &&
    !paused &&
    shouldSuggestQuestionnaireReview((likenessResult.data ?? []).map((r) => r.likeness_rating));
  // お相手の紹介があるときは、その下に出す（プロフィールの充実度と同じ）
  const reviewNudge = suggestReview ? (
    <Alert title={QUESTIONNAIRE_REVIEW_TEXT.title}>
      {QUESTIONNAIRE_REVIEW_TEXT.body}
      <span className="mt-2 flex flex-wrap gap-x-5 gap-y-1">
        {QUESTIONNAIRE_REVIEW_TEXT.actions.map((action) => (
          <Link
            key={action.step}
            href={`${PATHS.profile}?step=${action.step}`}
            className="font-bold text-brand-strong underline"
          >
            {action.label}
          </Link>
        ))}
      </span>
    </Alert>
  ) : null;

  return (
    <div className="space-y-8">
      <PhaseBadge phase={phase} />
      {locationResult.data ? (
        <LocationAutoRefresh updatedAt={locationResult.data.updated_at} />
      ) : null}
      <header>
        <p className="text-sm text-muted">
          {greetingFor()}、{name}さん
        </p>
        <h1 className="mt-0.5 animate-rise text-2xl font-extrabold leading-snug">
          <GlowAi
            text={
              fresh.length > 0
                ? "AIが先に話しておきました"
                : prelaunch
                  ? "事前登録ありがとうございます"
                  : outsideArea
                    ? OUTSIDE_AREA_TEXT.headline
                    : "今夜もAIがお相手と話します"
            }
          />
        </h1>
        {/* これまでにあなたのAIが話したお相手の人数（設計書の画面一覧。設計判断 126）。まだ話していなければ出さない */}
        {!prelaunch && conversations !== null && conversations > 0 ? (
          <p className="mt-2 text-sm text-muted">
            {CONVERSATION_COUNT_TEXT.note}：
            <span className="font-bold text-ink">
              {CONVERSATION_COUNT_TEXT.value(conversations)}
            </span>
          </p>
        ) : null}
      </header>

      {atPendingLimit && pendingLimit !== null ? (
        <Alert title={PENDING_LIMIT_TEXT.title}>{PENDING_LIMIT_TEXT.body(pendingLimit)}</Alert>
      ) : null}

      {/* その日に初めて開くと、さがすで選べる人数が1人分たまる（設計判断 123。付いたときだけ出す） */}
      {!paused && !prelaunch && !outsideArea ? <LoginBonus linkToDiscover /> : null}

      {paused ? (
        <Alert tone="warn" title="お相手探しはお休み中です">
          {prelaunch
            ? "再開すると、β版の公開からあなたのAIがお相手と話します。"
            : outsideArea
              ? OUTSIDE_AREA_TEXT.paused
              : "再開すると、今夜からあなたのAIがお相手と話します。"}
          <Link href={PATHS.settings} className="underline">
            設定
          </Link>
          から再開できます。
        </Alert>
      ) : null}

      {suggestWiderArea ? (
        <Alert title="お相手の地域を広げてみませんか？">
          この{NO_AI_MATCH_DAYS}
          日間、新しいAIマッチングがありませんでした。お相手の居住地を「となり」や「同じ地方」まで広げると、お相手の候補が増えます。
          <Link
            href={`${PATHS.profile}?step=partner-area`}
            className="mt-2 block font-bold text-brand-strong underline"
          >
            お相手の地域を広げる
          </Link>
        </Alert>
      ) : null}

      {fresh.length === 0 ? reviewNudge : null}
      {fresh.length === 0 ? <ProfileCompletenessNudge completeness={completeness} /> : null}

      {fresh.length > 0 ? (
        <section className="space-y-3" aria-labelledby="ai-matched">
          <div>
            <h2 id="ai-matched" className="text-lg font-bold">
              AIマッチングしたお相手
            </h2>
            <p className="mt-1 text-sm text-muted">
              あなたのAIが話してみて、相性がよさそうだったお相手です。会話を読んで、気になったら「いいね」。お互いに「いいね」で本マッチングです。
            </p>
          </div>
          <ul className="space-y-5">
            {fresh.map((p, i) => (
              <li
                key={p.proposal_id}
                className="animate-rise"
                style={{ animationDelay: `${120 + Math.min(i, 5) * 90}ms` }}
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
      ) : prelaunch ? (
        <>
          <PrelaunchCard
            emailNotifications={state.profileRow.email_notifications}
            prefecture={state.profile.prefecture}
          />
          {invite}
        </>
      ) : outsideArea ? (
        <>
          {paused ? null : (
            <section
              aria-labelledby="outside-area"
              className="glass animate-rise rounded-[var(--radius-card)] px-6 py-6 text-center"
            >
              <h2 id="outside-area" className="text-balance font-bold [word-break:auto-phrase]">
                {OUTSIDE_AREA_TEXT.title}
              </h2>
              <p className="mt-1 text-balance text-sm text-muted [word-break:auto-phrase]">
                {outsideAreaNote(state.profile.prefecture, serviceArea)}
                {state.profileRow.email_notifications
                  ? "始まったら、メールでお知らせします。"
                  : "始まったら、ここでお知らせします。"}
              </p>
            </section>
          )}
          {invite}
        </>
      ) : paused ? null : (
        <section className="glass ai-ring animate-rise overflow-hidden rounded-[var(--radius-card)] bg-[linear-gradient(135deg,color-mix(in_srgb,var(--color-glow-1)_14%,transparent),color-mix(in_srgb,var(--color-glow-3)_10%,transparent))] px-6 pb-6 pt-9 text-center">
          <AiOrb />
          <p className="mt-7 font-bold">あなたのAIが、毎晩お相手と話してみます</p>
          <p className="mt-1 text-sm text-muted">
            AIマッチングしたら、こことメールでお知らせします。あなたは待っているだけで大丈夫です。
          </p>
        </section>
      )}

      {fresh.length > 0 ? reviewNudge : null}
      {fresh.length > 0 ? <ProfileCompletenessNudge completeness={completeness} /> : null}

      {newMatches.length > 0 ? (
        <section className="space-y-3">
          <h2 className="text-lg font-bold">新しい本マッチング</h2>
          <ul className="-mx-4 flex gap-4 overflow-x-auto px-4 pb-1 pt-1">
            {newMatches.map((m, i) => (
              <li
                key={m.match_id}
                className="shrink-0 animate-pop"
                style={{ animationDelay: `${Math.min(i, 6) * 80}ms` }}
              >
                <Link
                  href={`${PATHS.messages}/${m.match_id}`}
                  className="flex w-20 flex-col items-center gap-1.5 text-center"
                >
                  <NewMatchAvatar
                    name={m.counterpart_name ?? "?"}
                    url={photos.get(m.counterpart_id)}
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
          <div className="flex items-baseline justify-between">
            <h2 className="text-lg font-bold">メッセージ</h2>
            <Link
              href={PATHS.messages}
              className="flex items-center text-sm font-bold text-brand dark:text-brand-strong"
            >
              すべて見る
              <ChevronRightIcon width={16} height={16} />
            </Link>
          </div>
          <ul className="glass divide-y divide-line/70 overflow-hidden rounded-[var(--radius-card)]">
            {talks.map((m) => (
              <li key={m.match_id}>
                <Link
                  href={`${PATHS.messages}/${m.match_id}`}
                  className="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-brand-soft/40"
                >
                  <Avatar name={m.counterpart_name ?? "?"} url={photos.get(m.counterpart_id)} />
                  <div className="min-w-0 flex-1">
                    <p className="font-bold">{m.counterpart_name ?? "お相手"}</p>
                    <p
                      className={`truncate text-sm ${m.unread_count > 0 ? "font-bold text-ink" : "text-muted"}`}
                    >
                      {m.last_message ?? "メッセージが届いています（有料会員で読めます）"}
                    </p>
                  </div>
                  <div className="shrink-0 space-y-1 text-right">
                    <p className="text-xs text-muted">
                      {formatChatListTime(m.last_message_at ?? m.created_at)}
                    </p>
                    {m.unread_count > 0 ? (
                      <span className="inline-block min-w-5 animate-pop rounded-full bg-brand px-1.5 text-center text-[11px] font-bold leading-5 text-white">
                        {m.unread_count}
                      </span>
                    ) : null}
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {/* β版の声（設計判断 94） */}
      <Link
        href={PATHS.feedback}
        className="glass flex items-center gap-3 rounded-2xl px-4 py-3 transition-transform hover:-translate-y-0.5"
      >
        <span className="min-w-0 flex-1 [word-break:auto-phrase]">
          <span className="block font-bold">ご意見を送る</span>
          <span className="block text-xs text-muted">
            使いにくいところや、ほしい機能を教えてください
          </span>
        </span>
        <ChevronRightIcon width={18} height={18} className="shrink-0 text-muted" />
      </Link>
    </div>
  );
}

/** 見出しの「AI」だけを光のグラデーションの文字にする（読み上げは、ふつうの文と同じ） */
function GlowAi({ text }: { text: string }) {
  const parts = text.split("AI");
  return (
    <>
      {parts.map((part, i) => (
        <span key={i}>
          {i > 0 ? <span className="text-aurora">AI</span> : null}
          {part}
        </span>
      ))}
    </>
  );
}

/** 事前登録の間のホーム：β版の公開を待つ間にできること。β版は首都圏から（設計判断 142） */
function PrelaunchCard({
  emailNotifications,
  prefecture,
}: {
  emailNotifications: boolean;
  prefecture: string | null;
}) {
  // 首都圏の外の人は、β版の公開の日ではなく、その地域で始まったときに話し始める（知らせる）
  const inLaunchArea = !prefecture || isInBetaLaunchArea(prefecture);
  const when = inLaunchArea ? "公開したら" : "始まったら";
  // 友だちの招待は、このすぐ下のカードで送れる（設計判断 143）
  const links = [
    {
      href: `${PATHS.agent}#sample`,
      icon: ChatIcon,
      label: "あなたのAIのサンプル会話をシェアする",
      note: "サンプル会話を画像にして、SNSで紹介できます",
    },
  ];
  return (
    <section
      aria-labelledby="prelaunch"
      className="glass ai-ring animate-rise space-y-4 overflow-hidden rounded-[var(--radius-card)] bg-[linear-gradient(135deg,color-mix(in_srgb,var(--color-glow-1)_14%,transparent),color-mix(in_srgb,var(--color-glow-3)_10%,transparent))] px-6 pb-6 pt-9"
    >
      <div className="text-center">
        <AiOrb />
        <h2 id="prelaunch" className="mt-7 text-balance font-bold [word-break:auto-phrase]">
          {inLaunchArea
            ? "β版の公開から、あなたのAIがお相手と話し始めます"
            : "お住まいの地域で始まったら、あなたのAIがお相手と話し始めます"}
        </h2>
        <p className="mt-1 text-balance text-sm text-muted [word-break:auto-phrase]">
          {betaLaunchAreaNote(prefecture)}
          {emailNotifications
            ? `${when}、メールでお知らせします。`
            : `${when}、ここでお知らせします。`}
          事前登録とβ版の期間中は、すべての機能が無料です。
        </p>
      </div>
      <ul className="space-y-2">
        {links.map((link) => {
          const Icon = link.icon;
          return (
            <li key={link.label}>
              <Link
                href={link.href}
                className="glass flex items-center gap-3 rounded-2xl px-4 py-3 transition-transform hover:-translate-y-0.5"
              >
                <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-brand-soft text-brand dark:text-brand-strong">
                  <Icon width={18} height={18} />
                </span>
                <span className="min-w-0 flex-1 [word-break:auto-phrase]">
                  <span className="block font-bold">{link.label}</span>
                  <span className="block text-xs text-muted">{link.note}</span>
                </span>
                <ChevronRightIcon width={18} height={18} className="shrink-0 text-muted" />
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
