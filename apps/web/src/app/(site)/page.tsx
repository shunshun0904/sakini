import {
  MEMBERSHIP_MONTHLY_YEN,
  MINIMUM_AGE,
  PATHS,
  formatServiceArea,
  formatYen,
  isNationwide,
} from "@sakini/shared";
import { FreePeriodNotice } from "@/components/free-period-notice";
import { ChatIcon, CheckIcon, HeartIcon, SparkleIcon, UserIcon } from "@/components/icons";
import { ButtonLink } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { getServiceArea } from "@/lib/service-area";
import { getServicePhase } from "@/lib/service-phase";

const STEPS = [
  {
    icon: UserIcon,
    label: "はじめに",
    title: "質問に答えて、あなたのAIをつくる",
    body: "好きなことや大切にしていること、話し方を答えると、あなたらしく話す「あなたのAI」ができます。",
  },
  {
    icon: SparkleIcon,
    label: "STEP 1　AIマッチング",
    title: "AIどうしが、先に話してみる",
    body: "毎晩、あなたのAIがお相手のAIとおしゃべり。お互いのAIが「相性がよさそう」と判断したら、AIマッチング。会話と一緒にお相手を紹介します。",
  },
  {
    icon: HeartIcon,
    label: "STEP 2　本マッチング",
    title: "お互いに「いいね」で、メッセージ",
    body: "会話を読んで気になったら「いいね」。お互いに「いいね」したら本マッチング。本人どうしでメッセージできます。",
  },
];

/**
 * 次世代のマッチングで、できること。
 * 効果を約束せず、仕組みと狙いで書く（景品表示法：効果をうたうと裏付けの資料を求められることがある）。
 * 見出しは折り返してよい位置で区切る（スマホ幅で単語の途中で改行されないように）
 */
const FEATURES = [
  {
    title: ["ミスマッチを減らすための、", "二段階マッチング"],
    body: "まずAIどうしが話して相性を確かめ（AIマッチング）、お互いに「いいね」したら本人どうしがつながります（本マッチング）。",
  },
  {
    title: ["合いそうな人とだけ、", "やり取りを始められる"],
    body: "お互いのAIが「相性がよさそう」と判断したお相手だけを紹介します。",
  },
  {
    title: ["会話を読んでから、", "「いいね」を決められる"],
    body: "AIどうしの会話と、あなたのAIが「合いそう」と思った理由を読んでから決められます。",
  },
  {
    title: ["最初のメッセージに", "悩まない"],
    body: "AIどうしの会話が、本人どうしの話のきっかけになります。",
  },
];

export default async function TopPage() {
  const [area, phase] = await Promise.all([getServiceArea(), getServicePhase()]);
  const signUpLabel = phase === "prelaunch" ? "無料で事前登録する" : "無料で登録する";

  return (
    <div className="space-y-10">
      <section className="-mx-4 -mt-6 bg-gradient-to-b from-brand-soft via-canvas to-canvas px-4 pb-4 pt-10 text-center">
        <p className="text-sm font-bold tracking-widest text-brand">次世代マッチングアプリ</p>
        <h1 className="mt-3 text-[2rem] font-extrabold leading-snug">
          出会う前に、
          <br />
          AIどうしが話しておく。
        </h1>
        <p className="mt-4 text-balance text-muted [word-break:auto-phrase]">
          お互いのAIが「相性がよさそう」と判断した人とだけ、やり取りが始まります。
        </p>

        <div className="mx-auto mt-8 max-w-xs space-y-2 text-left" aria-hidden="true">
          <p className="w-fit max-w-[85%] rounded-[20px] rounded-bl-md bg-surface px-4 py-2 text-sm shadow-sm">
            休日はカフェ巡りが好きなんです☕
          </p>
          <p className="ml-auto w-fit max-w-[85%] rounded-[20px] rounded-br-md bg-brand px-4 py-2 text-sm text-white shadow-sm">
            わかります！おすすめのお店、教えてほしいです
          </p>
          <p className="pt-1 text-center text-xs font-bold text-brand-strong">
            ＼ あなたのAIとお相手のAIの会話 ／
          </p>
        </div>

        <div className="mt-8 space-y-3">
          <ButtonLink href={PATHS.login}>{signUpLabel}</ButtonLink>
          <p className="text-sm text-muted">
            {phase === "prelaunch"
              ? "いま登録すると、β版の公開の日から、あなたのAIがお相手と話し始めます。"
              : "登録したら、あとはAIマッチングを待つだけです。"}
          </p>
        </div>
      </section>

      <section aria-labelledby="features" className="space-y-4">
        <h2 id="features" className="text-xl font-bold">
          次世代のマッチングで、できること
        </h2>
        <ul className="space-y-3">
          {FEATURES.map((feature) => (
            <li key={feature.title.join("")} className="flex gap-3">
              <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full bg-brand text-white">
                <CheckIcon width={16} height={16} strokeWidth={2.4} />
              </span>
              <div>
                <h3 className="font-bold">
                  {feature.title.map((part) => (
                    <span key={part} className="inline-block">
                      {part}
                    </span>
                  ))}
                </h3>
                <p className="mt-0.5 text-sm text-muted">{feature.body}</p>
              </div>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="how" className="space-y-4">
        <div>
          <h2 id="how" className="text-xl font-bold">
            二段階のマッチング
          </h2>
          <p className="mt-1 text-sm text-muted">
            AIが先に話す「AIマッチング」と、本人どうしがつながる「本マッチング」。
          </p>
        </div>
        <ol className="space-y-3">
          {STEPS.map((step) => {
            const Icon = step.icon;
            return (
              <li key={step.title}>
                <Card className="flex gap-4">
                  <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-brand-soft text-brand">
                    <Icon width={22} height={22} />
                  </span>
                  <div>
                    <p className="text-xs font-bold tracking-wider text-brand">{step.label}</p>
                    <h3 className="font-bold">{step.title}</h3>
                    <p className="mt-1 text-sm text-muted">{step.body}</p>
                  </div>
                </Card>
              </li>
            );
          })}
        </ol>
      </section>

      <section aria-labelledby="price" className="space-y-3">
        <h2 id="price" className="text-xl font-bold">
          料金
        </h2>
        <FreePeriodNotice phase={phase} />
        <Card className="space-y-3 text-sm">
          <div className="flex items-start gap-3">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-brand-soft text-brand">
              <HeartIcon width={18} height={18} />
            </span>
            <p>
              <span className="block font-bold">AIマッチング・本マッチング</span>
              どなたも無料です。
            </p>
          </div>
          <div className="flex items-start gap-3">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-brand-soft text-brand">
              <ChatIcon width={18} height={18} />
            </span>
            <p>
              <span className="block font-bold">本マッチング後のメッセージ</span>
              {phase === "live" ? null : "正式公開の後は、"}
              女性は無料。男性・その他の方は、有料会員（月額 {formatYen(MEMBERSHIP_MONTHLY_YEN)}
              ・税込）でご利用いただけます。
            </p>
          </div>
        </Card>
        <ButtonLink href={PATHS.pricing} variant="secondary">
          料金プランを見る
        </ButtonLink>
      </section>

      <section aria-labelledby="safe" className="space-y-3">
        <h2 id="safe" className="text-xl font-bold">
          安心して使えるように
        </h2>
        <Card className="space-y-2 text-sm">
          <p>
            ・全員、本人確認書類で年齢を確認しています（{MINIMUM_AGE}
            歳未満の方はご利用いただけません）
          </p>
          <p>・AIの会話に、電話番号やSNSなどの連絡先が入ることはありません</p>
          <p>・困ったときは、通報・ブロックがすぐにできます</p>
        </Card>
      </section>

      <section aria-labelledby="area" className="space-y-3">
        <h2 id="area" className="text-xl font-bold">
          提供エリア
        </h2>
        <Card>
          <p className="font-bold">{formatServiceArea(area)}</p>
          <p className="mt-1 text-sm text-muted">
            {isNationwide(area)
              ? "全国どこにお住まいでもご利用いただけます。"
              : "エリア外にお住まいの方は、待機リストで受け付けています。提供を始めたらメールでお知らせします。"}
          </p>
        </Card>
        <ButtonLink href={PATHS.login} variant="secondary">
          登録・ログイン
        </ButtonLink>
      </section>
    </div>
  );
}
