import type { Metadata } from "next";
import Link from "next/link";
import { PATHS, TERMS_VERSION, membershipSalesTerms, membershipTermItems } from "@sakini/shared";
import { LegalPage } from "@/components/legal-page";
import { Phrases } from "@/components/phrases";
import { publicPageMetadata } from "@/lib/indexing";

export const metadata: Metadata = publicPageMetadata(PATHS.commerce, {
  title: "特定商取引法に基づく表記",
});

/**
 * 特定商取引法に基づく表記（有料会員の販売条件）。事業者の情報は公開前に記入する。
 * 支払い・提供の時期・解約・返金は、申し込みの最終確認画面と同じ決まりの文（membershipTermItems・
 * membershipSalesTerms。設計判断 110）。プランは月額と3・6・12か月（設計判断 131）
 */
export default function CommercePage() {
  const terms = new Map(membershipTermItems("stripe").map((item) => [item.label, item.body]));
  const sales = membershipSalesTerms();
  const rows: [string, React.ReactNode][] = [
    ["販売事業者", "（公開前に記入）"],
    ["運営統括責任者", "（公開前に記入）"],
    ["所在地", "（公開前に記入）"],
    ["電話番号", "（公開前に記入）"],
    [
      "お問い合わせ",
      <Link key="contact" href={PATHS.contact} className="underline">
        お問い合わせフォーム
      </Link>,
    ],
    [
      "販売価格",
      <>
        有料会員（どのプランも、解約するまで同じ期間で自動更新します）：
        <ul className="my-1 list-disc pl-5">
          {sales.prices.map((price) => (
            <li key={price}>{price}</li>
          ))}
        </ul>
        AIマッチングと本マッチングは、どなたも無料です。女性は、本マッチング後のメッセージも無料です。
        <br />
        事前登録とβ版の期間中は、すべての機能を無料で提供します（有料会員の販売は、正式公開の日から始めます）。詳しくは
        <Link href={PATHS.pricing} className="underline">
          <Phrases text="料金プラン" />
        </Link>
        をご覧ください。
      </>,
    ],
    ["商品代金以外に必要な料金", "インターネットの接続料金・通信料金はお客様のご負担です。"],
    ["支払方法", terms.get("支払方法")],
    ["支払時期", sales.paymentTiming],
    ["提供時期", terms.get("使える時期")],
    ["解約", sales.cancellation],
    ["申込みの取り消し・返金", sales.refund],
    [
      "アプリでのお申し込み",
      "スマートフォンのアプリ（Android）では、Google Play の定期購入で申し込めます。お支払いは Google Play から、解約は Google Play の「定期購入」から行います。",
    ],
    ["動作環境", "スマートフォンまたはパソコンの最新のブラウザ"],
  ];

  return (
    <LegalPage title="特定商取引法に基づく表記" updatedAt={TERMS_VERSION}>
      <dl className="divide-y divide-line rounded-2xl border border-line bg-surface">
        {rows.map(([label, value]) => (
          <div key={label} className="grid gap-1 px-4 py-3 sm:grid-cols-[10rem_1fr]">
            <dt className="font-bold">
              <Phrases text={label} />
            </dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </LegalPage>
  );
}
