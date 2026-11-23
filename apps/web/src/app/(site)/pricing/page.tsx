import type { Metadata } from "next";
import Link from "next/link";
import type { ComponentType, SVGProps } from "react";
import {
  PATHS,
  PLAN_COLUMNS,
  PLAN_ROWS,
  planColumnFor,
  type MessagingAccessReason,
  type PlanCell,
  type PlanColumn,
} from "@sakini/shared";
import { ChatIcon, CheckIcon, HeartIcon, SparkleIcon } from "@/components/icons";
import { MembershipButton } from "@/components/membership-button";
import { ButtonLink } from "@/components/ui/button";
import { Card, PageTitle } from "@/components/ui/card";
import { formatMonthlyPrice, formatYen, getMonthlyPrice } from "@/lib/billing";
import { formatDate } from "@/lib/format";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const metadata: Metadata = {
  title: "料金プラン",
  description:
    "サキニのマッチングは、AIマッチングと本マッチングの二段階。どちらも無料です。本マッチング後のメッセージは、女性は無料、男性・その他の方は有料会員です。",
};

type Price = { label: string; free: boolean };

const STAGES: {
  step: string;
  name: string;
  icon: ComponentType<SVGProps<SVGSVGElement>>;
  prices: Price[];
  body: string;
}[] = [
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

const FAQ: { q: string; a: string }[] = [
  {
    q: "有料会員にならないと、マッチングできませんか？",
    a: "いいえ。AIマッチングも本マッチングも、どなたも無料です。有料会員が必要なのは、男性・その他の方が本マッチング後のメッセージを読む・送るときだけです。",
  },
  {
    q: "無料会員でも、メッセージが届いたことは分かりますか？",
    a: "はい。本マッチングしたことと、届いたメッセージの件数は、無料会員でも分かります。",
  },
  {
    q: "解約すると、それまでのやりとりは消えますか？",
    a: "消えません。もう一度有料会員になると、また読んだり送ったりできます。解約している間も、自分が送ったメッセージは読めます。",
  },
  {
    q: "女性は、メッセージも無料ですか？",
    a: "はい。AIマッチングから本マッチング後のメッセージまで無料です。その代わり、顔写真の登録が必要です。",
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
    };

/** ログインしていれば、本人のプランを読む（未ログインの人にも同じページを見せる） */
async function loadMyPlan(): Promise<MyPlan> {
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.auth.getClaims();
  const userId = data?.claims?.sub;
  if (!userId) return { kind: "guest" };

  const [profileResult, accessResult] = await Promise.all([
    supabase.from("profiles").select("status").eq("user_id", userId).maybeSingle(),
    supabase.rpc("messaging_access"),
  ]);
  const status = profileResult.data?.status;
  const access = accessResult.data?.[0];
  if (!access || (status !== "active" && status !== "paused")) return { kind: "registering" };
  return {
    kind: "signed_in",
    reason: access.reason === "female" || access.reason === "subscribed" ? access.reason : "none",
    periodEnd: access.current_period_end,
    cancelAtPeriodEnd: access.cancel_at_period_end,
  };
}

function PricePill({ price }: { price: Price }) {
  return (
    <span
      className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${
        price.free ? "bg-brand text-white" : "bg-ink/80 text-white"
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
        <CheckIcon width={20} height={20} className="mx-auto text-brand" strokeWidth={2.4} />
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

function MyPlanCard({ plan, priceLabel }: { plan: MyPlan; priceLabel: string | null }) {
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
  return (
    <section
      aria-labelledby="my-plan"
      className="space-y-3 rounded-[var(--radius-card)] border-2 border-brand bg-surface p-5"
    >
      <h2 id="my-plan" className="flex items-center gap-2 font-bold">
        あなたのプラン
        <span className="rounded-full bg-brand px-2.5 py-0.5 text-xs text-white">
          {column === "female" ? "女性" : column === "member" ? "有料会員" : "無料会員"}
        </span>
      </h2>
      {column === "female" ? (
        <p className="text-sm">
          AIマッチングから本マッチング後のメッセージまで、無料でご利用いただけます。
        </p>
      ) : column === "member" ? (
        <>
          <p className="text-sm">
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
      ) : (
        <>
          <p className="text-sm">
            AIマッチングと本マッチングは無料です。本マッチング後のメッセージを読む・送るには、有料会員への登録が必要です。
            {priceLabel ? <span className="mt-1 block font-bold">{priceLabel}</span> : null}
          </p>
          <MembershipButton mode="checkout" label="有料会員になる" />
        </>
      )}
    </section>
  );
}

/** 料金プラン（二段階のマッチングと、本マッチング後のメッセージの料金）。ログインしていなくても見られる */
export default async function PricingPage() {
  const [plan, price] = await Promise.all([loadMyPlan(), getMonthlyPrice()]);
  const priceLabel = formatMonthlyPrice(price);
  const yen = formatYen(price);
  const mine: PlanColumn | null = plan.kind === "signed_in" ? planColumnFor(plan.reason) : null;

  return (
    <div className="space-y-10">
      <PageTitle
        title="料金プラン"
        lead="サキニのマッチングは二段階。AIマッチングと本マッチングは、どなたも無料です。"
      />

      <MyPlanCard plan={plan} priceLabel={priceLabel} />

      <section aria-labelledby="stages" className="space-y-4">
        <h2 id="stages" className="text-xl font-bold">
          二段階のマッチング
        </h2>
        <ol className="space-y-3">
          {STAGES.map((stage, i) => {
            const Icon = stage.icon;
            return (
              <li key={stage.name} className="relative flex gap-4">
                {i < STAGES.length - 1 ? (
                  <span
                    aria-hidden="true"
                    className="absolute left-[21px] top-12 h-[calc(100%-2.25rem)] w-0.5 bg-brand-soft"
                  />
                ) : null}
                <span className="relative flex size-11 shrink-0 items-center justify-center rounded-full bg-brand-soft text-brand">
                  <Icon width={22} height={22} />
                </span>
                <div className="flex-1 space-y-2 rounded-[var(--radius-card)] border border-line bg-surface p-4">
                  <p className="text-xs font-bold tracking-wider text-brand">{stage.step}</p>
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
          プランの比較
        </h2>
        <div className="overflow-hidden rounded-[var(--radius-card)] border border-line bg-surface">
          <table className="w-full table-fixed text-center text-sm">
            <caption className="sr-only">
              女性、男性・その他の無料会員と有料会員で使えること
            </caption>
            <colgroup>
              <col className="w-[34%]" />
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
                    {row.label}
                    {row.note ? (
                      <span className="block text-[11px] font-normal text-muted">{row.note}</span>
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
                  {yen ? (
                    <>
                      <span className="block text-[11px] text-muted">月額</span>
                      <span className="font-bold">{yen}</span>
                      <span className="block text-[11px] text-muted">（税込）</span>
                    </>
                  ) : (
                    <span className="font-bold">準備中</span>
                  )}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section aria-labelledby="women" className="space-y-3">
        <h2 id="women" className="text-xl font-bold">
          女性の方へ
        </h2>
        <Card className="space-y-2 text-sm">
          <p>・メッセージまで、すべて無料です。</p>
          <p>・その代わり、顔がはっきり写ったご本人の写真の登録が必要です。</p>
          <p>・運営が写真を確認してから、AIマッチングが始まります。</p>
          <p>・写真は、運営の確認を通ったものだけを、AIマッチングしたお相手に表示します。</p>
        </Card>
      </section>

      <section aria-labelledby="membership" className="space-y-3">
        <h2 id="membership" className="text-xl font-bold">
          有料会員について
        </h2>
        <dl className="divide-y divide-line overflow-hidden rounded-[var(--radius-card)] border border-line bg-surface text-sm">
          {(
            [
              ["対象", "男性・その他の方（女性は無料です）"],
              ["できること", "本マッチングしたお相手とのメッセージ（読む・送る）"],
              ["料金", priceLabel ?? "準備中（お申し込みの画面に表示します）"],
              ["お支払い", "クレジットカード（決済サービス Stripe を利用します）"],
              ["更新", "1か月ごとに自動で更新します"],
              [
                "解約",
                "マイページの「お支払い・解約の管理」から、いつでも解約できます。解約した後も、お支払い済みの期間の終わりまで使えます",
              ],
              ["返金", "お支払い後の返金はお受けしていません（法令で認められる場合を除きます）"],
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
          {FAQ.map((item) => (
            <li key={item.q}>
              <details className="group px-4 py-3">
                <summary className="flex cursor-pointer list-none items-start justify-between gap-3 font-bold [&::-webkit-details-marker]:hidden">
                  <span>
                    <span className="mr-1 text-brand">Q.</span>
                    {item.q}
                  </span>
                  <span
                    aria-hidden="true"
                    className="mt-0.5 shrink-0 text-muted transition-transform group-open:rotate-45"
                  >
                    ＋
                  </span>
                </summary>
                <p className="mt-2 text-sm">
                  <span className="mr-1 font-bold text-brand">A.</span>
                  {item.a}
                </p>
              </details>
            </li>
          ))}
        </ul>
      </section>

      {plan.kind === "guest" ? (
        <section className="space-y-3 text-center">
          <ButtonLink href={PATHS.login}>無料で登録する</ButtonLink>
          <p className="text-sm text-muted">登録したら、あとはAIマッチングを待つだけです。</p>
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
