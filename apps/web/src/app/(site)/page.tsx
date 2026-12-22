import type { Metadata } from "next";
import Link from "next/link";
import {
  AI_PROMISE_TEXT,
  HOW_IT_WORKS_TEXT,
  MEMBERSHIP_MONTHLY_YEN,
  MINIMUM_AGE,
  PATHS,
  formatServiceArea,
  formatYen,
  isNationwide,
  questionnaireSize,
} from "@sakini/shared";
import type { ReactNode } from "react";
import { AppDownloadLink } from "@/components/app-download-link";
import { FaqList } from "@/components/faq-list";
import { FreePeriodNotice } from "@/components/free-period-notice";
import {
  ChatIcon,
  CheckIcon,
  HeartIcon,
  SendIcon,
  SparkleIcon,
  UserIcon,
} from "@/components/icons";
import { AiChatDemo } from "@/components/landing/ai-chat-demo";
import { HowItWorksSteps } from "@/components/landing/how-it-works";
import { PhaseBadge } from "@/components/phase-badge";
import { ButtonLink } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { publicEnv } from "@/lib/env";
import { publicPageMetadata } from "@/lib/indexing";
import { getServiceArea } from "@/lib/service-area";
import { getServicePhase } from "@/lib/service-phase";
import { topFaq } from "@/lib/top-faq";
import { TRIAL_TEXT } from "@/lib/trial";

export const metadata: Metadata = publicPageMetadata(PATHS.top);

/** 質問票の設問の数（定義から数える） */
const QUESTION_COUNT = questionnaireSize().questions;

/**
 * じっくり派に向けた案内（設計判断 135）。手間がかかることを正直に伝え、それが何に効くかは仕組みのとおりに書く
 */
const CAREFUL = {
  title: "じっくり派のための、AIマッチング",
  body: `はじめに${QUESTION_COUNT}問。答えるほど、AIがあなたらしく話します。毎晩の会話はおまかせ。`,
};

/**
 * 次世代のマッチングで、できること。
 * 効果を約束せず、仕組みと狙いで書く（景品表示法：効果をうたうと裏付けの資料を求められることがある）。
 * 見出しは折り返してよい位置で区切る（スマホ幅で単語の途中で改行されないように）
 */
const FEATURES = [
  {
    icon: HeartIcon,
    title: ["ミスマッチを減らすための、", "二段階マッチング"],
    body: "先にAIどうし、お互いに「いいね」したら本人どうし。",
  },
  {
    icon: SparkleIcon,
    title: ["数日かけた会話で、", "話の合い方を確かめる"],
    body: "一度きりではなく、少しずつ話します。",
  },
  {
    icon: ChatIcon,
    title: ["会話を読んでから、", "「いいね」を決められる"],
    body: "あなたのAIの感想も読めます。",
  },
  {
    icon: SendIcon,
    title: ["最初のメッセージに", "悩まない"],
    body: "AIどうしの会話が、話のきっかけに。",
  },
];

/** 最初の画面の下に並べる、仕組みの短い言葉（下の「安心して使えるように」と同じ内容） */
const HIGHLIGHTS = ["毎晩、AIどうしが会話", "全員、年齢を確認", "AIの会話に連絡先は出ない"];

/** 最初の画面に漂う光の粒（飾り） */
const SPARKS = [
  { at: "left-[7%] top-28 size-1.5", delay: "0s" },
  { at: "right-[9%] top-20 size-2", delay: "1.1s" },
  { at: "left-[14%] top-[22rem] size-1", delay: "2.2s" },
  { at: "right-[15%] top-[26rem] size-1.5", delay: "0.6s" },
  { at: "left-[45%] top-8 size-1", delay: "1.7s" },
];

/** グラデーションの角丸の印（アイコンを入れる） */
const BADGE =
  "flex shrink-0 items-center justify-center bg-[linear-gradient(135deg,var(--color-brand),var(--color-brand-2))] text-white shadow-[0_8px_22px_-10px_color-mix(in_srgb,var(--color-glow-1)_85%,transparent)]";

function SectionTitle({ id, children, lead }: { id: string; children: ReactNode; lead?: string }) {
  return (
    <div className="reveal">
      <h2 id={id} className="flex items-center gap-2.5 text-xl font-bold">
        <span
          aria-hidden="true"
          className="h-5 w-1.5 shrink-0 rounded-full bg-[linear-gradient(to_bottom,var(--color-glow-1),var(--color-glow-3))]"
        />
        {children}
      </h2>
      {lead ? <p className="mt-1 text-sm text-muted">{lead}</p> : null}
    </div>
  );
}

export default async function TopPage() {
  const [area, phase] = await Promise.all([getServiceArea(), getServicePhase()]);
  const signUpLabel = phase === "prelaunch" ? "無料で事前登録する" : "無料で登録する";
  // Google Play でアプリを公開してから出す（設計判断 127）
  const googlePlayPackage = publicEnv.googlePlayPackage;

  return (
    <div className="space-y-14">
      <PhaseBadge phase={phase} />
      <section className="relative isolate -mx-4 -mt-6 overflow-hidden px-4 pb-2 pt-10 text-center">
        <div
          aria-hidden="true"
          className="hero-glow pointer-events-none absolute inset-x-0 -top-10 -z-10 h-[34rem]"
        />
        {SPARKS.map((spark) => (
          <span
            key={spark.at}
            aria-hidden="true"
            className={`pointer-events-none absolute -z-10 animate-twinkle rounded-full bg-glow-1 shadow-[0_0_12px_2px_var(--color-glow-1)] ${spark.at}`}
            style={{ animationDelay: spark.delay }}
          />
        ))}

        <p className="glass ai-ring mx-auto inline-flex w-fit animate-rise items-center gap-1.5 rounded-full px-3.5 py-1 text-xs font-bold tracking-widest text-brand-strong">
          <SparkleIcon width={14} height={14} />
          次世代マッチングアプリ
        </p>
        <h1
          className="mt-4 animate-rise text-[clamp(1.75rem,7.8vw,2.125rem)] font-extrabold leading-snug"
          style={{ animationDelay: "80ms" }}
        >
          出会う前に、
          <br />
          {/* 狭い画面でも、言葉の途中では折り返さない */}
          <span className="inline-block">
            <span className="text-aurora">AIどうし</span>が
          </span>
          <span className="inline-block">話しておく。</span>
        </h1>
        <p
          className="mt-4 animate-rise text-balance text-muted [word-break:auto-phrase]"
          style={{ animationDelay: "160ms" }}
        >
          あなたのAIが、お相手のAIと数日話します。読んで、気になったら「いいね」。
        </p>

        <div className="animate-rise" style={{ animationDelay: "240ms" }}>
          <AiChatDemo />
        </div>

        <div className="mt-8 animate-rise space-y-3" style={{ animationDelay: "320ms" }}>
          <ButtonLink href={PATHS.login} className="animate-glow">
            {signUpLabel}
          </ButtonLink>
          <ButtonLink href={PATHS.trial} variant="secondary">
            {TRIAL_TEXT.link}
          </ButtonLink>
          {phase === "prelaunch" ? (
            <p className="text-sm text-muted">β版の公開の日から、話し始めます。</p>
          ) : null}
          {googlePlayPackage ? (
            <AppDownloadLink pkg={googlePlayPackage} placement="top_hero" />
          ) : null}
        </div>

        <ul className="mt-6 flex flex-wrap justify-center gap-2 text-xs font-bold text-ink">
          {HIGHLIGHTS.map((text, i) => (
            <li
              key={text}
              className="glass inline-flex animate-rise items-center gap-1 rounded-full px-3 py-1"
              style={{ animationDelay: `${400 + i * 80}ms` }}
            >
              <CheckIcon
                width={14}
                height={14}
                strokeWidth={2.4}
                className="text-brand dark:text-brand-strong"
              />
              {text}
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="careful" className="space-y-3">
        <SectionTitle id="careful">{CAREFUL.title}</SectionTitle>
        <Card className="reveal sheen flex gap-4">
          <span className={`${BADGE} size-11 rounded-2xl`}>
            <UserIcon width={20} height={20} />
          </span>
          <p className="text-sm">{CAREFUL.body}</p>
        </Card>
      </section>

      <section aria-labelledby="features" className="space-y-4">
        <SectionTitle id="features">次世代のマッチングで、できること</SectionTitle>
        <ul className="space-y-3">
          {FEATURES.map((feature) => {
            const Icon = feature.icon;
            return (
              <li key={feature.title.join("")} className="reveal">
                <Card className="sheen flex gap-4 transition-transform duration-300 hover:-translate-y-0.5">
                  <span className={`${BADGE} size-11 rounded-2xl`}>
                    <Icon width={20} height={20} />
                  </span>
                  <div>
                    <h3 className="font-bold leading-snug">
                      {feature.title.map((part) => (
                        <span key={part} className="inline-block">
                          {part}
                        </span>
                      ))}
                    </h3>
                    <p className="mt-1 text-sm text-muted">{feature.body}</p>
                  </div>
                </Card>
              </li>
            );
          })}
        </ul>
      </section>

      {/* 登録から本マッチングまでを、絵で見せる（設計判断 221。アプリのログイン前の画面と同じ文言と絵） */}
      <section aria-labelledby="how" className="space-y-4">
        <SectionTitle id="how" lead={HOW_IT_WORKS_TEXT.lead}>
          {HOW_IT_WORKS_TEXT.title}
        </SectionTitle>
        <HowItWorksSteps />
      </section>

      <section aria-labelledby="price" className="space-y-3">
        <SectionTitle id="price">料金</SectionTitle>
        <div className="reveal space-y-3">
          <FreePeriodNotice phase={phase} />
          <Card className="space-y-3 text-sm">
            <div className="flex items-start gap-3">
              <span className={`${BADGE} size-9 rounded-full`}>
                <HeartIcon width={18} height={18} />
              </span>
              <p>
                <span className="block font-bold">AIマッチング・本マッチング</span>
                どなたも無料です。
              </p>
            </div>
            <div className="flex items-start gap-3">
              <span className={`${BADGE} size-9 rounded-full`}>
                <ChatIcon width={18} height={18} />
              </span>
              <p>
                <span className="block font-bold">本マッチング後のメッセージ</span>
                {phase === "live" ? null : "正式公開の後は、"}
                女性は無料。男性・その他の方は月額 {formatYen(MEMBERSHIP_MONTHLY_YEN)}（税込）。
              </p>
            </div>
          </Card>
          <ButtonLink href={PATHS.pricing} variant="secondary">
            料金プランを見る
          </ButtonLink>
        </div>
      </section>

      <section aria-labelledby="safe" className="space-y-3">
        <SectionTitle id="safe">安心して使えるように</SectionTitle>
        <Card className="reveal text-sm">
          <ul className="space-y-2.5">
            {[
              `全員、書類で年齢を確認（${MINIMUM_AGE}歳未満は利用できません）`,
              "AIの会話に、連絡先は出ません",
              "通報・ブロックが、すぐにできます",
            ].map((text) => (
              <li key={text} className="flex gap-2.5">
                <span className={`${BADGE} mt-0.5 size-5 rounded-full`}>
                  <CheckIcon width={12} height={12} strokeWidth={2.8} />
                </span>
                <span>{text}</span>
              </li>
            ))}
          </ul>
        </Card>
        <ButtonLink href={PATHS.promise} variant="secondary">
          {AI_PROMISE_TEXT.link}
        </ButtonLink>
      </section>

      <section aria-labelledby="faq" className="space-y-3">
        <SectionTitle id="faq">よくある質問</SectionTitle>
        <div className="reveal space-y-3">
          <FaqList items={topFaq(phase)} />
          <p className="text-sm text-muted">
            ほかの質問は、
            <Link
              href={PATHS.help}
              className="font-bold text-brand underline dark:text-brand-strong"
            >
              ヘルプ
            </Link>
            へ
          </p>
        </div>
      </section>

      <section aria-labelledby="area" className="space-y-3">
        <SectionTitle id="area">提供エリア</SectionTitle>
        <div className="reveal space-y-3">
          <Card>
            <p className="font-bold">{formatServiceArea(area)}</p>
            {isNationwide(area) ? null : (
              <p className="mt-1 text-sm text-muted">エリア外の方は、待機リストで受け付けます。</p>
            )}
          </Card>
          <ButtonLink href={PATHS.login} variant="secondary">
            登録・ログイン
          </ButtonLink>
          {googlePlayPackage ? (
            <AppDownloadLink pkg={googlePlayPackage} placement="top_bottom" />
          ) : null}
        </div>
      </section>
    </div>
  );
}
