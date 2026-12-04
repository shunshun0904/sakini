import type { Metadata } from "next";
import Link from "next/link";
import type { ComponentType, SVGProps } from "react";
import {
  MEMBERSHIP_LONG_PLANS_NOTE,
  MEMBERSHIP_MONTHLY_YEN,
  MEMBERSHIP_PLANS,
  MEMBERSHIP_PRICE_INLINE,
  MEMBERSHIP_PRICE_LABEL,
  MEMBERSHIP_REFUND_FORMULA,
  NIGHTLY_AI_SESSIONS,
  PATHS,
  PLAN_COLUMNS,
  PLAN_ROWS,
  REFERRAL_AI_BONUS_DAYS,
  REFERRAL_AI_BONUS_MULTIPLIER,
  REFERRAL_MONTHLY_LIMIT,
  SERVICE_PHASE_LABELS,
  formatYen,
  isFreePhase,
  isMembershipPlanMonths,
  membershipPlanName,
  membershipPlanPriceLabel,
  planColumnFor,
  toMessagingAccessReason,
  type MembershipPlanMonths,
  type MessagingAccessReason,
  type PlanCell,
  type PlanColumn,
  type ServicePhase,
} from "@sakini/shared";
import { FreePeriodNotice } from "@/components/free-period-notice";
import { ChatIcon, CheckIcon, HeartIcon, SparkleIcon } from "@/components/icons";
import { MembershipButton } from "@/components/membership-button";
import { Phrases } from "@/components/phrases";
import { ButtonLink } from "@/components/ui/button";
import { Card, PageTitle } from "@/components/ui/card";
import { formatDate } from "@/lib/format";
import { publicPageMetadata } from "@/lib/indexing";
import { getServicePhase } from "@/lib/service-phase";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const metadata: Metadata = publicPageMetadata(PATHS.pricing, {
  title: "料金プラン",
  description:
    "Sakiniのマッチングは、AIマッチングと本マッチングの二段階。どちらも無料です。本マッチング後のメッセージは、女性は無料、男性・その他の方は有料会員です。",
});

type Price = { label: string; free: boolean };

type Stage = {
  step: string;
  name: string;
  icon: ComponentType<SVGProps<SVGSVGElement>>;
  prices: Price[];
  body: string;
};

const STAGES: Stage[] = [
  {
    step: "STEP 1",
    name: "AIマッチング",
    icon: SparkleIcon,
    prices: [{ label: "どなたも無料", free: true }],
    body: "毎晩、あなたのAIがお相手のAIとおしゃべり。お互いのAIが「相性がよさそう」と判断したら、AIマッチング。会話と一緒にお相手を紹介します。",
  },
  {
    step: "STEP 2",
    name: "本マッチング",
    icon: HeartIcon,
    prices: [{ label: "どなたも無料", free: true }],
    body: "AIどうしの会話を読んで、気になったら「いいね」。お互いに「いいね」したら本マッチングです。",
  },
  {
    step: "本マッチングの後",
    name: "メッセージ",
    icon: ChatIcon,
    prices: [
      { label: "女性は無料", free: true },
      { label: "男性・その他は有料会員", free: false },
    ],
    body: "本人どうしで、メッセージのやりとりを始めます。",
  },
];

/** β版までは、メッセージも全員が無料（正式公開の後の料金は、説明に書き添える） */
function stagesFor(phase: ServicePhase): Stage[] {
  if (!isFreePhase(phase)) return STAGES;
  return STAGES.map((stage) =>
    stage.name === "メッセージ"
      ? {
          ...stage,
          prices: [{ label: "β版の期間中は全員無料", free: true }],
          body: "本人どうしで、メッセージのやりとりを始めます。正式公開の後は、女性は無料、男性・その他の方は有料会員です。",
        }
      : stage,
  );
}

type Faq = { q: string; a: string };

/** β版までのよくある質問（料金の質問の前に出す） */
const FREE_PHASE_FAQ: Record<"prelaunch" | "beta", Faq[]> = {
  prelaunch: [
    {
      q: "事前登録とは何ですか？",
      a: "β版の公開の前に、登録とあなたのAIの準備を済ませておけます。β版を公開したら、その日からあなたのAIがお相手と話し始めます。",
    },
  ],
  beta: [],
};
const FREE_PERIOD_FAQ: Faq = {
  q: "β版の期間中も、料金はかかりますか？",
  a: "かかりません。β版の期間中は、本マッチング後のメッセージを含め、すべての機能をどなたも無料でご利用いただけます。正式公開で料金が始まるときは、このページとメールでお知らせします。",
};

function faqFor(phase: ServicePhase): Faq[] {
  if (phase === "live") return FAQ;
  return [...FREE_PHASE_FAQ[phase], FREE_PERIOD_FAQ, ...FAQ];
}

const FAQ: Faq[] = [
  {
    q: "有料会員にならないと、マッチングできませんか？",
    a: "いいえ。AIマッチングも本マッチングも、どなたも無料です。有料会員が必要なのは、男性・その他の方が本マッチング後のメッセージを読む・送るときだけです。",
  },
  {
    q: "無料会員でも、メッセージが届いたことは分かりますか？",
    a: "はい。本マッチングしたことと、届いたメッセージの件数は、無料会員でも分かります。",
  },
  {
    q: "3・6・12か月のプランは、どう違いますか？",
    a: "期間の分をまとめてお支払いいただくかわりに、1か月あたりの料金が安くなります（12か月なら1か月あたり 1,980円）。どのプランも、解約するまで同じ期間で自動で更新します。できることは月額のプランと同じです。",
  },
  {
    q: "3・6・12か月のプランの途中で退会したら、返金はありますか？",
    a: `あります。ご請求により、${MEMBERSHIP_REFUND_FORMULA}を返金します（0円以下になるときは返金しません）。ご請求は、お問い合わせフォームからお受けします。月額のプランは返金しません。`,
  },
  {
    q: "プランの期間を変えられますか？",
    a: "今のプランの期間が終わってから、別のプランを申し込めます。マイページの「お支払い・解約の管理」で解約し、期間が終わってから、新しいプランを申し込んでください。",
  },
  {
    q: "解約すると、それまでのやりとりは消えますか？",
    a: "消えません。もう一度有料会員になると、また読んだり送ったりできます。解約している間も、自分が送ったメッセージは読めます。",
  },
  {
    q: "女性は、メッセージも無料ですか？",
    a: "はい。AIマッチングから本マッチング後のメッセージまで無料です。",
  },
  {
    q: "友だちを紹介すると、特典はありますか？",
    a: `はい。マイページの招待リンクから友だちが登録し、年齢確認が済むと、あなたと友だちの両方に特典があります。男性・その他の方は有料会員が1か月無料、女性は${REFERRAL_AI_BONUS_DAYS}日間、毎晩のAIの会話が${REFERRAL_AI_BONUS_MULTIPLIER}倍（1晩に最大${NIGHTLY_AI_SESSIONS}回→${NIGHTLY_AI_SESSIONS * REFERRAL_AI_BONUS_MULTIPLIER}回）になります。紹介した人が受け取れる特典は、1か月に${REFERRAL_MONTHLY_LIMIT}人分までです。`,
  },
  {
    q: "登録したあとで、性別を変えられますか？",
    a: "年齢確認が終わった後は、ご自身では変更できません。お問い合わせフォームからご連絡ください。",
  },
];

type MyPlan =
  | { kind: "guest" }
  | { kind: "registering" }
  | {
      kind: "signed_in";
      reason: MessagingAccessReason;
      periodEnd: string | null;
      cancelAtPeriodEnd: boolean;
      /** 有料会員のプランの期間（分からなければ null。設計判断 131） */
      planMonths: MembershipPlanMonths | null;
    };

/** ログインしていれば、本人のプランを読む（未ログインの人にも同じページを見せる） */
async function loadMyPlan(): Promise<MyPlan> {
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.auth.getClaims();
  const userId = data?.claims?.sub;
  if (!userId) return { kind: "guest" };

  const [profileResult, accessResult, subscriptionResult] = await Promise.all([
    supabase.from("profiles").select("status").eq("user_id", userId).maybeSingle(),
    supabase.rpc("messaging_access"),
    supabase.from("subscriptions").select("plan_months").eq("user_id", userId).maybeSingle(),
  ]);
  const status = profileResult.data?.status;
  const access = accessResult.data?.[0];
  if (!access || (status !== "active" && status !== "paused")) return { kind: "registering" };
  return {
    kind: "signed_in",
    reason: toMessagingAccessReason(access.reason),
    periodEnd: access.current_period_end,
    cancelAtPeriodEnd: access.cancel_at_period_end,
    planMonths: isMembershipPlanMonths(subscriptionResult.data?.plan_months)
      ? subscriptionResult.data.plan_months
      : null,
  };
}

function PricePill({ price }: { price: Price }) {
  return (
    <span
      className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${
        price.free ? "bg-brand text-white" : "bg-ink/80 text-canvas"
      }`}
    >
      {price.label}
    </span>
  );
}

function Cell({ value }: { value: PlanCell }) {
  if (value === true) {
    return (
      <>
        <CheckIcon
          width={20}
          height={20}
          className="mx-auto text-brand dark:text-brand-strong"
          strokeWidth={2.4}
        />
        <span className="sr-only">使える</span>
      </>
    );
  }
  if (value === false) {
    return (
      <>
        <span aria-hidden="true" className="text-lg text-muted">
          ×
        </span>
        <span className="sr-only">使えない</span>
      </>
    );
  }
  return <span className="font-bold">{value}</span>;
}

function MyPlanCard({ plan, phase }: { plan: MyPlan; phase: ServicePhase }) {
  if (plan.kind === "guest") return null;
  if (plan.kind === "registering") {
    return (
      <Card className="space-y-3">
        <h2 className="font-bold">登録の手続きの途中です</h2>
        <ButtonLink href={PATHS.onboarding}>登録の手続きを続ける</ButtonLink>
      </Card>
    );
  }

  const column = planColumnFor(plan.reason);
  // β版までは申し込みを受け付けない（有料会員中の人は、お支払い・解約の管理だけ出す）
  const free = isFreePhase(phase) && column === "free";
  return (
    <section
      aria-labelledby="my-plan"
      className="space-y-3 rounded-[var(--radius-card)] border-2 border-brand bg-surface p-5"
    >
      <h2 id="my-plan" className="flex items-center gap-2 font-bold">
        あなたのプラン
        <span className="rounded-full bg-brand px-2.5 py-0.5 text-xs text-white">
          {column === "female"
            ? "女性"
            : column === "member"
              ? "有料会員"
              : free
                ? SERVICE_PHASE_LABELS[phase].title
                : "無料会員"}
        </span>
      </h2>
      {column === "female" ? (
        <p className="text-sm">
          AIマッチングから本マッチング後のメッセージまで、無料でご利用いただけます。
        </p>
      ) : column === "member" ? (
        <>
          <p className="text-sm">
            {plan.planMonths ? (
              <span className="mb-1 block font-bold">{membershipPlanName(plan.planMonths)}</span>
            ) : null}
            本マッチングしたお相手と、メッセージを読む・送ることができます。
            {plan.periodEnd ? (
              <span className="mt-1 block text-muted">
                {plan.cancelAtPeriodEnd
                  ? `解約の予約済み：${formatDate(plan.periodEnd)}までご利用いただけます`
                  : `次の更新日：${formatDate(plan.periodEnd)}`}
              </span>
            ) : null}
          </p>
          <MembershipButton mode="portal" label="お支払い・解約の管理" variant="secondary" />
        </>
      ) : free ? (
        <p className="text-sm">
          β版の期間中は、本マッチング後のメッセージを含め、すべての機能を無料でご利用いただけます。
          <span className="mt-1 block text-muted">
            正式公開の後は、メッセージを読む・送るのに有料会員（{MEMBERSHIP_PRICE_INLINE}
            ）が必要です。申し込みは正式公開の後に始まります。
          </span>
        </p>
      ) : (
        <>
          <p className="text-sm">
            AIマッチングと本マッチングは無料です。本マッチング後のメッセージを読む・送るには、有料会員への登録が必要です。
            <span className="mt-1 block font-bold">{MEMBERSHIP_PRICE_LABEL}</span>
            <span className="block text-muted">{MEMBERSHIP_LONG_PLANS_NOTE}</span>
          </p>
          <MembershipButton mode="checkout" label="有料会員になる" />
        </>
      )}
    </section>
  );
}

/** 料金プラン（二段階のマッチングと、本マッチング後のメッセージの料金）。ログインしていなくても見られる */
export default async function PricingPage() {
  const [plan, phase] = await Promise.all([loadMyPlan(), getServicePhase()]);
  const mine: PlanColumn | null = plan.kind === "signed_in" ? planColumnFor(plan.reason) : null;
  // 事前登録・β版の間は、料金は「正式公開の後」のものとして見せる
  const free = isFreePhase(phase);

  return (
    <div className="space-y-10">
      <PageTitle
        title="料金プラン"
        lead="Sakiniのマッチングは二段階。AIマッチングと本マッチングは、どなたも無料です。"
      />

      <FreePeriodNotice phase={phase} />

      <MyPlanCard plan={plan} phase={phase} />

      <section aria-labelledby="stages" className="space-y-4">
        <h2 id="stages" className="text-xl font-bold">
          二段階のマッチング
        </h2>
        <ol className="space-y-3">
          {stagesFor(phase).map((stage, i) => {
            const Icon = stage.icon;
            return (
              <li key={stage.name} className="relative flex gap-4">
                {i < STAGES.length - 1 ? (
                  <span
                    aria-hidden="true"
                    className="absolute left-[21px] top-12 h-[calc(100%-2.25rem)] w-0.5 bg-brand-soft"
                  />
                ) : null}
                <span className="relative flex size-11 shrink-0 items-center justify-center rounded-full bg-brand-soft text-brand dark:text-brand-strong">
                  <Icon width={22} height={22} />
                </span>
                <div className="flex-1 space-y-2 rounded-[var(--radius-card)] border border-line bg-surface p-4">
                  <p className="text-xs font-bold tracking-wider text-brand dark:text-brand-strong">
                    {stage.step}
                  </p>
                  <h3 className="text-lg font-extrabold leading-tight">{stage.name}</h3>
                  <div className="flex flex-wrap gap-1.5">
                    {stage.prices.map((price) => (
                      <PricePill key={price.label} price={price} />
                    ))}
                  </div>
                  <p className="text-sm text-muted">{stage.body}</p>
                </div>
              </li>
            );
          })}
        </ol>
      </section>

      <section aria-labelledby="compare" className="space-y-4">
        <h2 id="compare" className="text-xl font-bold">
          {free ? "正式公開後のプランの比較" : "プランの比較"}
        </h2>
        {free ? (
          <p className="text-sm text-muted">
            β版の期間中は、この表にかかわらず、すべての機能をどなたも無料でご利用いただけます。
          </p>
        ) : null}
        <div className="overflow-hidden rounded-[var(--radius-card)] border border-line bg-surface">
          <table className="w-full table-fixed text-center text-sm">
            <caption className="sr-only">
              女性、男性・その他の無料会員と有料会員で使えること
            </caption>
            {/* 見出しの列は、320px の幅でも「本マッチング」などが1行に入る広さにする（設計判断 186） */}
            <colgroup>
              <col className="w-[38%]" />
              <col />
              <col />
              <col />
            </colgroup>
            <thead className="bg-canvas text-xs">
              <tr>
                <td rowSpan={2} />
                <th scope="col" rowSpan={2} className="px-1 py-2 align-bottom">
                  {mine === "female" ? <MineMark /> : null}
                  女性
                </th>
                <th scope="colgroup" colSpan={2} className="px-1 pt-2 text-muted">
                  男性・その他
                </th>
              </tr>
              <tr>
                {PLAN_COLUMNS.filter((c) => c.group).map((c) => (
                  <th key={c.id} scope="col" className="px-1 pb-2 pt-1">
                    {mine === c.id ? <MineMark /> : null}
                    {c.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {PLAN_ROWS.map((row) => (
                <tr key={row.id}>
                  <th scope="row" className="px-3 py-3 text-left font-bold">
                    <Phrases text={row.label} />
                    {row.note ? (
                      <Phrases
                        className="block text-[11px] font-normal text-muted"
                        text={row.note}
                      />
                    ) : null}
                  </th>
                  {PLAN_COLUMNS.map((c) => (
                    <td
                      key={c.id}
                      className={`px-1 py-3 ${mine === c.id ? "bg-brand-soft/60" : ""}`}
                    >
                      <Cell value={row.cells[c.id]} />
                    </td>
                  ))}
                </tr>
              ))}
              <tr>
                <th scope="row" className="px-3 py-3 text-left font-bold">
                  料金
                </th>
                <td
                  className={`px-1 py-3 font-bold ${mine === "female" ? "bg-brand-soft/60" : ""}`}
                >
                  無料
                </td>
                <td className={`px-1 py-3 font-bold ${mine === "free" ? "bg-brand-soft/60" : ""}`}>
                  無料
                </td>
                <td className={`px-1 py-3 ${mine === "member" ? "bg-brand-soft/60" : ""}`}>
                  <span className="block text-[11px] text-muted">月額</span>
                  <span className="font-bold">{formatYen(MEMBERSHIP_MONTHLY_YEN)}</span>
                  <span className="block text-[11px] text-muted">（税込）</span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        {/* 狭い列の中では語の途中で改行してしまうため、表の下に書く（設計判断 186） */}
        <p className="text-xs text-muted">
          ※有料会員の長いプランは、1か月あたり
          {formatYen(Math.min(...MEMBERSHIP_PLANS.map((p) => p.perMonthYen)))}からです。
        </p>
      </section>

      <section aria-labelledby="profile-photos" className="space-y-3">
        <h2 id="profile-photos" className="text-xl font-bold">
          写真とプロフィール
        </h2>
        <Card className="space-y-2 text-sm">
          <p>・写真は、女性も男性・その他の方も任意です。</p>
          <p>・AIマッチングしたお相手は、あなたの写真とプロフィールを見て「いいね」を決めます。</p>
          <p>・写真は、運営の確認を通ったものだけを、お相手に表示します。</p>
          <p>・プロフィールの充実度は、マイページで確かめられます。</p>
        </Card>
      </section>

      <section aria-labelledby="membership" className="space-y-3">
        <h2 id="membership" className="text-xl font-bold">
          {free ? "有料会員について（正式公開後）" : "有料会員について"}
        </h2>
        <dl className="divide-y divide-line overflow-hidden rounded-[var(--radius-card)] border border-line bg-surface text-sm">
          {(
            [
              ["対象", "男性・その他の方（女性は無料です）"],
              ["できること", "本マッチングしたお相手とのメッセージ（読む・送る）"],
              [
                "料金",
                <ul key="prices" className="space-y-0.5">
                  {MEMBERSHIP_PLANS.map((p) => (
                    <li key={p.months}>{membershipPlanPriceLabel(p.months)}</li>
                  ))}
                </ul>,
              ],
              ...(free
                ? ([["申し込み", "正式公開の後に始まります（β版の期間中は不要です）"]] as const)
                : []),
              ["お支払い", "クレジットカード（決済サービス Stripe を利用します）"],
              [
                "更新",
                "プランの期間（1・3・6・12か月）ごとに、解約するまで同じ期間で自動で更新します。3・6・12か月のプランは、更新日の7日前にメールでお知らせします",
              ],
              [
                "解約",
                "マイページの「お支払い・解約の管理」から、いつでも解約できます。解約した後も、お支払い済みの期間の終わりまで使えます",
              ],
              [
                "返金",
                `月額のプランは、お支払い後の返金をお受けしていません（法令で認められる場合を除きます）。3・6・12か月のプランの期間の途中で退会したときは、ご請求により、${MEMBERSHIP_REFUND_FORMULA}を返金します`,
              ],
              ["プランの変更", "今のプランの期間が終わってから、別のプランを申し込めます"],
              ["退会したとき", "有料会員は、その時点で解約されます"],
            ] as const
          ).map(([label, value]) => (
            <div key={label} className="grid grid-cols-[6.5rem_1fr] gap-3 px-4 py-3">
              <dt className="font-bold">{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
        <p className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
          <Link href={PATHS.commerce} className="underline">
            特定商取引法に基づく表記
          </Link>
          <Link href={PATHS.terms} className="underline">
            利用規約
          </Link>
        </p>
      </section>

      <section aria-labelledby="faq" className="space-y-3">
        <h2 id="faq" className="text-xl font-bold">
          よくある質問
        </h2>
        <ul className="divide-y divide-line overflow-hidden rounded-[var(--radius-card)] border border-line bg-surface">
          {faqFor(phase).map((item) => (
            <li key={item.q}>
              <details className="group px-4 py-3">
                <summary className="flex cursor-pointer list-none items-start justify-between gap-3 font-bold [&::-webkit-details-marker]:hidden">
                  <span>
                    <span className="mr-1 text-brand dark:text-brand-strong">Q.</span>
                    <Phrases text={item.q} />
                  </span>
                  <span
                    aria-hidden="true"
                    className="mt-0.5 shrink-0 text-muted transition-transform group-open:rotate-45"
                  >
                    ＋
                  </span>
                </summary>
                <p className="mt-2 text-sm">
                  <span className="mr-1 font-bold text-brand dark:text-brand-strong">A.</span>
                  {item.a}
                </p>
              </details>
            </li>
          ))}
        </ul>
      </section>

      {plan.kind === "guest" ? (
        <section className="space-y-3 text-center">
          <ButtonLink href={PATHS.login}>
            {phase === "prelaunch" ? "無料で事前登録する" : "無料で登録する"}
          </ButtonLink>
          <p className="text-sm text-muted">
            {phase === "prelaunch"
              ? "β版の公開の日から、あなたのAIがお相手と話し始めます。"
              : "登録したら、あとはAIマッチングを待つだけです。"}
          </p>
        </section>
      ) : null}
    </div>
  );
}

/** 比較の表で、本人の列に付ける印 */
function MineMark() {
  return (
    <span className="mx-auto mb-1 block w-fit rounded-full bg-brand px-1.5 text-[10px] font-bold leading-4 text-white">
      あなた
    </span>
  );
}
