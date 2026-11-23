import type { Metadata } from "next";
import Link from "next/link";
import { MEMBERSHIP_PRICE_LABEL, PATHS, TERMS_VERSION } from "@sakini/shared";
import { LegalPage } from "@/components/legal-page";

export const metadata: Metadata = { title: "特定商取引法に基づく表記" };

/** 特定商取引法に基づく表記（有料会員の販売条件）。事業者の情報は公開前に記入する */
export default function CommercePage() {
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
        有料会員：{MEMBERSHIP_PRICE_LABEL}
        <br />
        AIマッチングと本マッチングは、どなたも無料です。女性は、本マッチング後のメッセージも無料です。
        <br />
        事前登録とβ版の期間中は、すべての機能を無料で提供します（有料会員の販売は、正式公開の日から始めます）。詳しくは
        <Link href={PATHS.pricing} className="underline">
          料金プラン
        </Link>
        をご覧ください。
      </>,
    ],
    ["商品代金以外に必要な料金", "インターネットの接続料金・通信料金はお客様のご負担です。"],
    ["支払方法", "クレジットカード（決済サービス Stripe を利用します）"],
    [
      "支払時期",
      "お申し込みのときに初回分をお支払いいただき、以後は1か月ごとの更新日に自動でお支払いいただきます。",
    ],
    ["提供時期", "お支払いの手続きが終わりしだい、すぐにご利用いただけます。"],
    [
      "解約",
      "マイページの「お支払い・解約の管理」から、いつでも解約できます。解約した後も、お支払い済みの期間の終わりまでご利用いただけます。",
    ],
    [
      "返金",
      "サービスの性質上、お支払い後の返金はお受けしていません（法令で認められる場合を除きます）。",
    ],
    ["動作環境", "スマートフォンまたはパソコンの最新のブラウザ"],
  ];

  return (
    <LegalPage title="特定商取引法に基づく表記" updatedAt={TERMS_VERSION}>
      <dl className="divide-y divide-line rounded-2xl border border-line bg-surface">
        {rows.map(([label, value]) => (
          <div key={label} className="grid gap-1 px-4 py-3 sm:grid-cols-[10rem_1fr]">
            <dt className="font-bold">{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </LegalPage>
  );
}
