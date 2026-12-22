import type { Metadata } from "next";
import Link from "next/link";
import {
  AI_CHAT_TALKERS_TEXT,
  AUTO_MATCHING_TEXT,
  CONVERSATION_COUNT_TEXT,
  HOME_LIKED_TEXT,
  HOME_MATCHING_TEXT,
  LIKENESS_REVIEW,
  NO_CANDIDATES_TEXT,
  PATHS,
  PENDING_LIMIT_TEXT,
  PRELAUNCH_INVITE_LEAD,
  PROPOSAL_LIST_TEXT,
  QUESTIONNAIRE_REVIEW_TEXT,
  compatibilityPercent,
  greetingFor,
  agentWord,
  areaWithDistance,
  dailyQuestion,
  pendingLimitReached,
  prefectureName,
  proposalNote,
  proposalView,
  referralRewardKind,
  shouldSuggestQuestionnaireReview,
  talkNextNote,
  toTalkStatus,
  widenActions,
} from "@sakini/shared";
import { AgentAvatar } from "@/components/agent-avatar";
import { AiOrb } from "@/components/ai-orb";
import { DailyQuestion } from "@/components/daily-question";
import { LocationAutoRefresh } from "@/components/location-auto-refresh";
import { LoginBonus } from "@/components/login-bonus";
import { PhaseBadge } from "@/components/phase-badge";
import { Phrases } from "@/components/phrases";
import { Avatar, NewMatchAvatar } from "@/components/avatar";
import { ChatIcon, ChevronRightIcon } from "@/components/icons";
import { InviteCard } from "@/components/invite-card";
import { ProfileCompletenessNudge } from "@/components/profile-completeness";
import { NoCandidatesCard } from "@/components/no-candidates-card";
import { ProposalCard } from "@/components/proposal-card";
import { WebPushCard } from "@/components/web-push-card";
import { Alert } from "@/components/ui/alert";
import { formatChatListTime, formatDate } from "@/lib/format";
import { interestLabels, toReasons } from "@/lib/interests";
import { requirePageAccess } from "@/lib/onboarding";
import { avatarPhotoUrls, firstPhotoUrls } from "@/lib/photos";
import { loadProfileCompleteness } from "@/lib/profile-completeness";
import { loadReferralSummary } from "@/lib/referral-rewards";
import { webPushPublicKey } from "@/lib/push-settings";
import { getServicePhase } from "@/lib/service-phase";

export const metadata: Metadata = { title: "ホーム" };

export default async function HomePage() {
  const { supabase, user, state } = await requirePageAccess(PATHS.home);

  const [
    proposalsResult,
    matchesResult,
    completeness,
    likenessResult,
    phase,
    locationResult,
    limitsResult,
    conversationResult,
    talkersResult,
    personaResult,
    answersResult,
    exhaustedResult,
  ] = await Promise.all([
    supabase.rpc("list_my_proposals"),
    supabase.rpc("list_my_matches"),
    loadProfileCompleteness(supabase, user.id),
    supabase.rpc("my_recent_likeness_ratings", { p_limit: LIKENESS_REVIEW.recent }),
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
    // この1週間で、あなたのAIと話した人の数（設計判断 193。読めなくてもホームは出す）
    supabase.rpc("my_ai_chat_talker_count", { p_days: AI_CHAT_TALKERS_TEXT.days }),
    // あなたのAIの話し方（見出しの横のアバターの表情に使う。設計判断 201。読めなくてもホームは出す）
    supabase
      .from("agent_personas")
      .select("style")
      .eq("user_id", user.id)
      .eq("is_active", true)
      .maybeSingle(),
    // 待つ日の「今日の1問」と「ひとこと」に使う、本人の回答（設計判断 241。読めなくてもホームは出す）
    supabase
      .from("questionnaire_answers")
      .select("question_id, answer, updated_at")
      .eq("user_id", user.id),
    // 条件に合う方と全員組み終えたか（設計判断 245。読めなくてもホームは出す）
    supabase.rpc("my_candidates_exhausted"),
  ]);
  if (proposalsResult.error) throw proposalsResult.error;
  if (matchesResult.error) throw matchesResult.error;

  const now = new Date();
  // あなたの返事を待っているお相手（AI どうしが話している途中も含む。途中は期限切れにしない。設計判断 197）
  const proposals = (proposalsResult.data ?? []).map((p) => {
    const talk = toTalkStatus(p.talk_status);
    const view = proposalView(
      {
        status: p.status,
        expiresAt: p.expires_at,
        matchId: p.match_id,
        matchStatus: p.match_status,
        talking: talk === "talking",
      },
      now,
    );
    return { ...p, talk, view };
  });
  const fresh = proposals.filter((p) => p.view === "awaiting_you");
  // いいねして、お相手の返事を待っている人（会話の途中も含む。設計判断 244）
  const liked = proposals.filter((p) => p.view === "awaiting_partner");
  const matches = matchesResult.data ?? [];
  const newMatches = matches.filter((m) => m.status === "active" && !m.last_message_at);
  const talks = matches.filter((m) => m.last_message_at).slice(0, 3);
  // カードには大きな写真、丸い顔写真には小さな写し（設計判断 240）
  const [photos, avatars] = await Promise.all([
    firstPhotoUrls(
      supabase,
      fresh.map((p) => p.counterpart_id),
    ),
    avatarPhotoUrls(
      supabase,
      [...liked, ...newMatches, ...talks].map((m) => m.counterpart_id),
    ),
  ]);

  const paused = state.profile.status === "paused";
  const name = state.profileRow.display_name ?? "あなた";
  const conversations = conversationResult.error ? null : (conversationResult.data ?? 0);
  const talkers = talkersResult.error ? null : (talkersResult.data ?? 0);
  const agentStyle = personaResult.error
    ? null
    : ((personaResult.data?.style ?? null) as Record<string, unknown> | null);
  // 事前登録の間は、AIマッチングはまだ始まらない（β版の公開から）
  const prelaunch = phase === "prelaunch";
  // 事前登録の間は、友だちの招待をホームに出す（設計判断 143。読めなければ出さない）
  const referral = prelaunch
    ? await loadReferralSummary(supabase, user.id).catch((error: unknown) => {
        console.error("[home] failed to load the referral summary", error);
        return null;
      })
    : null;
  // 毎晩の自動のAIマッチングを止めているか（設計判断 197。さがすの会話と、途中の会話は続く）
  const autoOff = !prelaunch && !paused && !state.profileRow.auto_matching;
  // 返事を待っているお相手がいない日は、あなたのAIのひとことと、今日の1問を出す（設計判断 241）。
  // お休み中は、毎晩の反映が止まっているので出さない
  const answers =
    fresh.length === 0 && !paused && !answersResult.error ? (answersResult.data ?? []) : null;
  // 条件に合う方と全員組み終えた人には、理由と、条件を広げる案内を出す（設計判断 245）
  const exhausted =
    fresh.length === 0 && !prelaunch && !paused && !autoOff && exhaustedResult.data === true;
  const word =
    answers && agentStyle
      ? agentWord({
          seed: user.id,
          style: agentStyle,
          rows: answers,
          prelaunch,
          matchingTonight: !prelaunch && !autoOff && !exhausted,
          conversations,
          now,
        })
      : null;
  // 返事待ちが上限に達したら、毎晩の自動のAIマッチングを止めているので案内する（設計判断 124）。
  // 自分で止めているときは、そちらを案内する
  const pendingLimit = limitsResult.data?.max_pending_proposals ?? null;
  const atPendingLimit =
    !prelaunch &&
    !paused &&
    !autoOff &&
    pendingLimit !== null &&
    pendingLimitReached(fresh.length, pendingLimit);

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

  const webPushKey = !paused && !prelaunch ? webPushPublicKey() : null;

  return (
    <div className="space-y-8">
      <PhaseBadge phase={phase} />
      {locationResult.data ? (
        <LocationAutoRefresh updatedAt={locationResult.data.updated_at} />
      ) : null}
      <header className="flex items-start gap-4">
        <div className="min-w-0 flex-1">
          <p className="text-sm text-muted">
            {greetingFor()}、{name}さん
          </p>
          {/* 横にアバターが並ぶので、言葉の区切りで改行する（設計判断 186・201） */}
          <h1 className="mt-0.5 animate-rise text-balance text-2xl font-extrabold leading-snug [word-break:auto-phrase]">
            <GlowAi
              text={
                exhausted
                  ? NO_CANDIDATES_TEXT.headline
                  : HOME_MATCHING_TEXT.headline({
                      awaitingYou: fresh.length,
                      talking: fresh.some((p) => p.talk === "talking"),
                      prelaunch,
                      autoMatching: !autoOff,
                    })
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
          {/* この1週間で、あなたのAIと話した人の数（前向きな数だけ。設計判断 193）。0人なら出さない */}
          {!prelaunch && talkers !== null && talkers > 0 ? (
            <p className="mt-1 text-sm text-muted">
              {AI_CHAT_TALKERS_TEXT.note}：
              <span className="font-bold text-ink">{AI_CHAT_TALKERS_TEXT.value(talkers)}</span>
            </p>
          ) : null}
        </div>
        {/* あなたのAIのアバター（本人にだけ見せる。押すと、あなたのAIの画面へ。設計判断 201） */}
        {agentStyle ? (
          <Link
            href={PATHS.agent}
            aria-label="あなたのAIを見る"
            className="flex shrink-0 animate-pop flex-col items-center gap-0.5 rounded-2xl p-1 text-[11px] font-bold text-muted transition-transform hover:scale-105"
          >
            <AgentAvatar seed={user.id} style={agentStyle} size={60} />
            あなたのAI
          </Link>
        ) : null}
      </header>

      {/* アバターの真下に、吹き出しで話す（読み上げでは、だれのことばかを先に伝える） */}
      {word ? (
        <div className="relative -mt-5 animate-rise rounded-2xl border border-line bg-surface px-4 py-3 text-sm leading-6 shadow-sm">
          <span
            aria-hidden="true"
            className="absolute -top-[7px] right-7 size-3 rotate-45 border-l border-t border-line bg-surface"
          />
          <p className="[word-break:auto-phrase]">
            <span className="sr-only">あなたのAIのひとこと：</span>
            {word}
          </p>
        </div>
      ) : null}

      {atPendingLimit && pendingLimit !== null ? (
        <Alert title={PENDING_LIMIT_TEXT.title}>{PENDING_LIMIT_TEXT.body(pendingLimit)}</Alert>
      ) : null}

      {autoOff ? (
        <Alert title={AUTO_MATCHING_TEXT.homeTitle}>
          {AUTO_MATCHING_TEXT.homeBody}
          <Link href={PATHS.settings} className="underline">
            設定
          </Link>
          から、また始められます。
        </Alert>
      ) : null}

      {/* その日に初めて開くと、さがすで選べる人数が1人分たまる（設計判断 123。付いたときだけ出す） */}
      {!paused && !prelaunch ? <LoginBonus linkToDiscover /> : null}

      {/* iPhone への通知の案内（設計判断 252）。まだ受け取っていない iPhone・iPad だけに出て、閉じられる */}
      {webPushKey ? <WebPushCard publicKey={webPushKey} place="home" /> : null}

      {paused ? (
        <Alert tone="warn" title="お相手探しはお休み中です">
          {prelaunch
            ? "再開すると、β版の公開からあなたのAIがお相手と話します。"
            : "再開すると、今夜からあなたのAIがお相手と話します。"}
          <Link href={PATHS.settings} className="underline">
            設定
          </Link>
          から再開できます。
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
            <p className="mt-1 text-sm text-muted">{HOME_MATCHING_TEXT.sectionLead}</p>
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
                  lazy={i > 0}
                  interests={interestLabels(p.counterpart_interests)}
                  highlight={toReasons(p.my_reasons)[0]}
                  highlightLabel={PROPOSAL_LIST_TEXT.highlight(p.talk)}
                  note={proposalNote(
                    {
                      view: p.view,
                      talk: p.talk,
                      likesFrom: p.likes_from,
                      expiresAt: p.expires_at,
                    },
                    now,
                  )}
                  compatibility={compatibilityPercent(p.compatibility)}
                  talking={
                    p.talk === "talking"
                      ? {
                          day: p.talk_day ?? null,
                          days: p.talk_days ?? null,
                          next: talkNextNote(p.talk_next_at, now),
                        }
                      : null
                  }
                />
              </li>
            ))}
          </ul>
        </section>
      ) : prelaunch ? (
        <>
          <PrelaunchCard emailNotifications={state.profileRow.email_notifications} />
          {referral ? (
            <InviteCard
              summary={referral}
              myKind={referralRewardKind(state.profileRow.gender)}
              aiBonusUntilLabel={referral.aiBonusUntil ? formatDate(referral.aiBonusUntil) : null}
              phase={phase}
              lead={PRELAUNCH_INVITE_LEAD}
            />
          ) : null}
        </>
      ) : paused || autoOff ? null : exhausted ? (
        <NoCandidatesCard conversations={conversations} actions={widenActions(answers ?? [])} />
      ) : (
        <section className="glass ai-ring animate-rise overflow-hidden rounded-[var(--radius-card)] bg-[linear-gradient(135deg,color-mix(in_srgb,var(--color-glow-1)_14%,transparent),color-mix(in_srgb,var(--color-glow-3)_10%,transparent))] px-6 pb-6 pt-9 text-center">
          <AiOrb />
          <p className="mt-7 text-balance font-bold [word-break:auto-phrase]">
            {HOME_MATCHING_TEXT.waitingTitle}
          </p>
          <p className="mt-1 text-balance text-sm text-muted [word-break:auto-phrase]">
            {HOME_MATCHING_TEXT.waitingBody}
          </p>
        </section>
      )}

      {answers ? <DailyQuestion state={dailyQuestion(answers, user.id, now)} /> : null}

      {fresh.length > 0 ? reviewNudge : null}
      {fresh.length > 0 ? <ProfileCompletenessNudge completeness={completeness} /> : null}

      {/* いいねしたお相手が、どこへ行ったか分からなくならないように出す（設計判断 244） */}
      {liked.length > 0 ? (
        <section className="space-y-3" aria-labelledby="liked">
          <div>
            <h2 id="liked" className="text-lg font-bold">
              {HOME_LIKED_TEXT.title}
            </h2>
            <p className="mt-1 text-sm text-muted">{HOME_LIKED_TEXT.lead}</p>
          </div>
          <ul className="glass divide-y divide-line/70 overflow-hidden rounded-[var(--radius-card)]">
            {liked.map((p) => (
              <li key={p.proposal_id}>
                <Link
                  href={`${PATHS.proposals}/${p.proposal_id}`}
                  className="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-brand-soft/40"
                >
                  <Avatar
                    name={p.counterpart_name ?? "お相手"}
                    url={avatars.get(p.counterpart_id)}
                  />
                  <div className="min-w-0 flex-1">
                    <p className="font-bold">{p.counterpart_name ?? "お相手"}</p>
                    <p className="text-sm text-muted">
                      {HOME_LIKED_TEXT.row(p.talk, p.expires_at)}
                    </p>
                  </div>
                  <ChevronRightIcon width={16} height={16} className="shrink-0 text-muted" />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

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
                    url={avatars.get(m.counterpart_id)}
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
                  <Avatar name={m.counterpart_name ?? "?"} url={avatars.get(m.counterpart_id)} />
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

/** 事前登録の間のホーム：β版の公開を待つ間にできること */
function PrelaunchCard({ emailNotifications }: { emailNotifications: boolean }) {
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
          β版の公開から、あなたのAIがお相手と話し始めます
        </h2>
        <p className="mt-1 text-balance text-sm text-muted [word-break:auto-phrase]">
          {emailNotifications
            ? "公開したら、メールでお知らせします。"
            : "公開したら、ここでお知らせします。"}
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
                  <Phrases className="block font-bold" text={link.label} />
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
