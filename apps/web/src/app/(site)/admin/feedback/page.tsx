import { Card, PageTitle } from "@/components/ui/card";
import {
  sinceDaysAgo,
  summarizeFeedback,
  summarizeWithdrawalChoices,
  type FeedbackItem,
} from "@/lib/admin-feedback";
import { requireOperatorPage } from "@/lib/admin-page";
import { formatDateTime } from "@/lib/format";

/** 集計する期間（日） */
const DAYS = 90;

/**
 * 利用者の声（β版の声。設計判断 94）：直近90日の、退会の理由・本マッチングのあとの一言・ご意見（ホームと問い合わせ）。
 * 退会の理由は利用者と結び付けていない。ご意見と一言も、ここでは誰のものかを出さない（読むのは中身だけ）。
 * 退会の手前の画面で選ばれた数（設計判断 125。これも利用者と結び付けていない）も出す
 */
export default async function AdminFeedbackPage() {
  const { admin } = await requireOperatorPage();
  const { data, error } = await admin
    .from("feedback")
    .select("id, source, category, reasons, rating, body, created_at")
    .gte("created_at", sinceDaysAgo(DAYS))
    .order("created_at", { ascending: false })
    .limit(2000);
  if (error) throw error;
  const { data: choiceRows, error: choiceError } = await admin
    .from("withdrawal_choices")
    .select("choice")
    .gte("created_at", sinceDaysAgo(DAYS))
    .limit(10000);
  if (choiceError) throw choiceError;
  const summary = summarizeFeedback(data ?? []);
  const { withdrawal, afterMatch, opinions } = summary;
  const choices = summarizeWithdrawalChoices(choiceRows ?? []);

  return (
    <div className="space-y-6">
      <PageTitle
        title="利用者の声"
        lead={`直近${DAYS}日の、退会の理由・退会の手前で選ばれたもの・本マッチングのあとの一言・ご意見（ホームとお問い合わせ）です。退会の理由と退会の手前で選ばれたものは、利用者と結び付けずに残しています。`}
      />

      <section className="space-y-3" aria-labelledby="after-match">
        <h2 id="after-match" className="text-lg font-bold">
          本マッチングのあとの一言
        </h2>
        <Card className="space-y-3 text-sm">
          <p>
            「AIどうしの会話は、お相手を選ぶのに役立ちましたか？」：回答 {afterMatch.answered}件
            {afterMatch.average !== null ? `・平均 ${afterMatch.average.toFixed(1)} / 5` : ""}
            ・答えなかった {afterMatch.skipped}件
          </p>
          <ul className="space-y-1" aria-label="一言の分布">
            {afterMatch.distribution.map((d) => (
              <li key={d.rating} className="flex justify-between gap-3">
                <span>
                  {d.rating}：{d.label}
                </span>
                <span className="font-bold">{d.count}件</span>
              </li>
            ))}
          </ul>
        </Card>
        <ItemList items={afterMatch.comments} empty="ひとことは、まだありません。" />
      </section>

      <section className="space-y-3" aria-labelledby="withdrawal">
        <h2 id="withdrawal" className="text-lg font-bold">
          退会の理由
        </h2>
        <Card className="space-y-3 text-sm">
          <p>
            理由を選ぶか書いた退会：{withdrawal.total}
            件（いくつでも選べるので、合計は件数より多くなる）
          </p>
          {withdrawal.reasons.length > 0 ? (
            <ul className="space-y-1" aria-label="退会の理由の件数">
              {withdrawal.reasons.map((r) => (
                <li key={r.label} className="flex justify-between gap-3">
                  <span>{r.label}</span>
                  <span className="font-bold">{r.count}件</span>
                </li>
              ))}
            </ul>
          ) : null}
        </Card>
        <ItemList items={withdrawal.comments} empty="ひとことは、まだありません。" />
      </section>

      <section className="space-y-3" aria-labelledby="withdrawal-choices">
        <h2 id="withdrawal-choices" className="text-lg font-bold">
          退会の手前で選ばれたもの
        </h2>
        <Card className="space-y-3 text-sm">
          <p>
            設定の「退会の手続きへ」を押したあとの画面で選ばれた数です（お休みも有料会員だけやめるも使えない人には、この画面を出していません）。
          </p>
          <ul className="space-y-1" aria-label="退会の手前で選ばれた数">
            {choices.map((c) => (
              <li key={c.choice} className="flex justify-between gap-3">
                <span>{c.label}</span>
                <span className="font-bold">{c.count}件</span>
              </li>
            ))}
          </ul>
        </Card>
      </section>

      <section className="space-y-3" aria-labelledby="opinions">
        <h2 id="opinions" className="text-lg font-bold">
          ご意見
        </h2>
        <ItemList items={opinions} empty="ご意見は、まだありません。" />
      </section>
    </div>
  );
}

function ItemList({ items, empty }: { items: FeedbackItem[]; empty: string }) {
  if (items.length === 0) return <p className="text-sm text-muted">{empty}</p>;
  return (
    <ul className="space-y-2">
      {items.map((item) => (
        <li key={item.id}>
          <Card className="space-y-1 text-sm">
            <p className="text-xs text-muted">
              {formatDateTime(item.createdAt)}
              {item.label ? `・${item.label}` : ""}
            </p>
            <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{item.body}</p>
          </Card>
        </li>
      ))}
    </ul>
  );
}
