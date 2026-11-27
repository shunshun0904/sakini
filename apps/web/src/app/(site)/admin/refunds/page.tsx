import { MEMBERSHIP_REFUND_FORMULA } from "@sakini/shared";
import { PageTitle } from "@/components/ui/card";
import { requireOperatorPage } from "@/lib/admin-page";
import { RefundCalculator } from "./refund-calculator";

/**
 * 返金の計算（設計判断 132・133）：3・6・12か月のプランを期間の途中で退会した人から、お問い合わせで返金の請求が
 * あったときに、返金の額を規約の式で出す。払った額・更新日・退会した日は、Stripe か Google Play の注文で確かめて入れる。
 * この画面は計算だけで、DB も決済も読まず、入れた値も送らない（返金は Stripe のダッシュボードか Play Console で行う。
 * 手順書 4.2）
 */
export default async function AdminRefundsPage() {
  await requireOperatorPage();

  return (
    <div className="space-y-6">
      <PageTitle
        title="返金の計算"
        lead={`3・6・12か月のプランの期間の途中で退会した人への返金の額です。返金額 ＝ ${MEMBERSHIP_REFUND_FORMULA}（0円以下なら返金しません）。払った額・更新日・退会した日は、Stripe か Google Play の注文で確かめて入れてください。`}
      />
      <RefundCalculator />
      <p className="text-xs text-muted">
        Stripe はダッシュボードのその支払いで、Google Play は Play Console
        の注文で「部分的な払い戻し」を選んで返金します。Google Play
        は課税前の額か払い戻し率を入れるので、表示される課税後の額がこの返金額になるように入れてください（手順書
        4.2）。
      </p>
    </div>
  );
}
