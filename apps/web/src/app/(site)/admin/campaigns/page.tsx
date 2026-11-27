import Link from "next/link";
import { Alert } from "@/components/ui/alert";
import { Card, PageTitle } from "@/components/ui/card";
import {
  CAMPAIGN_PERIOD_LABELS,
  CAMPAIGN_PERIODS,
  campaignSince,
  campaignTableRows,
  parseCampaignPeriod,
} from "@/lib/admin-campaigns";
import { requireOperatorPage } from "@/lib/admin-page";

/**
 * 広告・キャンペーン（Notion #12。設計判断 129）：広告などのリンク（utm 付き）から来て登録した人を、
 * 来た元・媒体・キャンペーン・登録した場所ごとに、登録・利用開始・有料会員の数で出す。
 * 利用者は出さない（数だけ）。審査用アカウントは数えない。クリック数と費用は、広告会社の管理画面で見る
 */
export default async function AdminCampaignsPage(props: PageProps<"/admin/campaigns">) {
  const { admin } = await requireOperatorPage();
  const params = await props.searchParams;
  const period = parseCampaignPeriod(params.period);
  const since = campaignSince(period);

  const [rows, totals] = await Promise.all([
    admin.rpc("admin_signup_attributions", since ? { p_since: since } : {}),
    admin.rpc("admin_signup_totals", since ? { p_since: since } : {}),
  ]);
  if (rows.error) throw rows.error;
  if (totals.error) throw totals.error;
  const table = campaignTableRows(rows.data ?? []);
  const total = totals.data?.[0] ?? { registered: 0, attributed: 0 };

  return (
    <div className="space-y-6">
      <PageTitle
        title="広告・キャンペーン"
        lead="広告などのリンク（utm 付き）から来て登録した人の数です。登録は初めて規約に同意したとき、利用開始は手続きを終えて年齢確認が済んだとき、有料会員は支払いが始まったとき（無料期間は含めない）で数えます。クリック数と費用は、広告会社の管理画面で見てください。"
      />

      <nav className="flex gap-2 text-sm" aria-label="集計する期間">
        {CAMPAIGN_PERIODS.map((p) => (
          <Link
            key={p}
            href={`/admin/campaigns?period=${p}`}
            aria-current={p === period ? "page" : undefined}
            className={`rounded-full border px-4 py-1.5 ${
              p === period ? "border-brand bg-brand text-white" : "border-line bg-surface"
            }`}
          >
            {CAMPAIGN_PERIOD_LABELS[p]}
          </Link>
        ))}
      </nav>

      <Card className="space-y-1 text-sm">
        <p>
          {CAMPAIGN_PERIOD_LABELS[period]}に登録した人：{total.registered}人（うち広告などから
          {total.attributed}人）
        </p>
        <p className="text-xs text-muted">
          Web は広告などのリンクから来て30日以内に登録した人を、最後に来た広告で数えます。アプリは
          Google Play
          の参照元で数えます（アプリを入れてから30日以内の登録）。退会した人も、数は残します。
        </p>
      </Card>

      {table.length === 0 ? (
        <Alert>この期間に、広告などのリンクから来て登録した人はいません。</Alert>
      ) : (
        <div className="overflow-x-auto rounded-[var(--radius-card)] border border-line bg-surface">
          {/* 数（登録・利用開始・有料会員）が横に動かさなくても見えるよう、媒体・キャンペーン・登録した場所は
              来た元の下にまとめる */}
          <table className="w-full min-w-[400px] text-sm">
            <caption className="sr-only">広告などの来た元ごとの登録・利用開始・有料会員</caption>
            <thead>
              <tr className="border-b border-line text-left text-xs text-muted">
                <th scope="col" className="px-3 py-2 font-bold">
                  来た元（媒体・キャンペーン・登録した場所）
                </th>
                <th scope="col" className="whitespace-nowrap px-3 py-2 text-right font-bold">
                  登録
                </th>
                <th scope="col" className="whitespace-nowrap px-3 py-2 text-right font-bold">
                  利用開始
                </th>
                <th scope="col" className="whitespace-nowrap px-3 py-2 text-right font-bold">
                  有料会員
                </th>
              </tr>
            </thead>
            <tbody>
              {table.map((row) => (
                <tr key={row.key} className="border-b border-line last:border-0">
                  <th scope="row" className="px-3 py-2 text-left align-top">
                    <span className="block break-all font-bold">{row.source}</span>
                    <span className="block break-all text-xs font-normal text-muted">
                      {row.medium}・{row.campaign}・{row.platform}
                    </span>
                  </th>
                  <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">
                    {row.registered}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">
                    {row.activated}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">
                    {row.paid}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
