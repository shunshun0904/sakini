import Link from "next/link";
import type { ReactNode } from "react";
import { Alert } from "@/components/ui/alert";
import { Card, PageTitle } from "@/components/ui/card";
import { requireOperatorPage } from "@/lib/admin-page";
import {
  formatGap,
  formatRate,
  GAP_LIST_LIMIT,
  GAP_THRESHOLD,
  MIN_DECIDED,
  MIN_TALKERS,
  type PopularityPoint,
  type PopularityRow,
  POPULARITY_PERIODS,
  parsePopularityPeriod,
  summarizePopularity,
} from "@/lib/ai-popularity";
import { recordOperatorAction } from "@/lib/audit";
import { PopularityScatter, type ScatterPerson } from "./scatter";

const UNNAMED = "（未設定）";
const THRESHOLD_POINTS = Math.round(GAP_THRESHOLD * 100);

/**
 * AIのモテと本人のモテ（設計判断 193）：AI と話した人の反応（AIのモテ）と、本人への反応（本人のモテ）を
 * 利用者ごとに見比べる。散布図と、差の大きい人（AIの盛りすぎの疑い・AIが本人の良さを出せていない）を出す。
 * 運営だけが見る（本人には、自分の AI と話した人数だけを出す。オーナーの判断。2026-12-04）
 */
export default async function AiPopularityPage(props: PageProps<"/admin/ai-popularity">) {
  const { admin, operator } = await requireOperatorPage();
  const params = await props.searchParams;
  const days = parsePopularityPeriod(params.days);
  // 利用者ごとの反応（誰がどれだけ「いいね」されたか）を見たことを残す（設計判断 85）
  await recordOperatorAction(admin, operator.id, {
    action: "view_ai_popularity",
    detail: { days },
  });

  const { data, error } = await admin.rpc("admin_ai_popularity", { p_days: days });
  if (error) throw error;
  // 型は null を含まないが、表示名の未設定と本人らしさを付けていない人は null が来る
  const rows: PopularityRow[] = (data ?? []).map((r) => ({
    ...r,
    display_name: r.display_name ?? null,
    likeness_avg: r.likeness_avg === null ? null : Number(r.likeness_avg),
  }));
  const summary = summarizePopularity(rows);
  const scatter: ScatterPerson[] = summary.points.map((p) => ({
    name: p.row.display_name ?? UNNAMED,
    ai: p.ai,
    person: p.person,
    gap: p.gap,
    side: p.side,
  }));
  const everyone = [...summary.points].sort(
    (a, b) => b.gap - a.gap || a.row.user_id.localeCompare(b.row.user_id),
  );

  return (
    <div className="space-y-6">
      <PageTitle
        title="AIのモテと本人のモテ"
        lead="AI と話した人の反応（AIのモテ）と、本人への反応（本人のモテ）を、利用者ごとに見比べます。この画面は運営だけが見ます（本人には、自分の AI と話した人数だけを出します）。審査用のアカウントと挙動テストの利用者は数えません。"
      />

      <nav className="flex gap-2 text-sm" aria-label="集計する期間">
        {POPULARITY_PERIODS.map((p) => (
          <Link
            key={p}
            href={`/admin/ai-popularity?days=${p}`}
            aria-current={p === days ? "page" : undefined}
            className={`rounded-full border px-4 py-1.5 ${
              p === days ? "border-brand bg-brand text-white" : "border-line bg-surface"
            }`}
          >
            直近{p}日
          </Link>
        ))}
      </nav>

      <Card className="space-y-4">
        <dl className="grid grid-cols-2 gap-4 text-sm sm:grid-cols-4">
          <Stat
            label="散布図に出せる人"
            value={`${summary.points.length}人`}
            note={`AIのモテだけ ${summary.aiOnly}人・本人のモテだけ ${summary.personOnly}人`}
          />
          <Stat label="AIのモテの平均" value={formatRate(summary.aiMean)} />
          <Stat label="本人のモテの平均" value={formatRate(summary.personMean)} />
          <Stat
            label="差の大きい人"
            value={`${summary.aiHigherCount + summary.personHigherCount}人`}
            note={`AIのほうが高い ${summary.aiHigherCount}人・本人のほうが高い ${summary.personHigherCount}人`}
          />
        </dl>
        <ul className="list-disc space-y-1 pl-5 text-xs text-muted">
          <li>
            AIのモテ：AI と話した人のうち、「楽しかった」を押した人の割合（話した人が{MIN_TALKERS}
            人以上の人だけ）
          </li>
          <li>
            本人のモテ：届いた提案で返事が済んだうち、「いいね」された割合（{MIN_DECIDED}
            件以上の人だけ）
          </li>
          <li>
            差：（AIのモテ − 平均）−（本人のモテ −
            平均）。平均は、散布図に出せる人の割合の平均です。 +{THRESHOLD_POINTS}
            ポイント以上を「AIのほうが高い」、−{THRESHOLD_POINTS}
            ポイント以下を「本人のほうが高い」とします
          </li>
          <li>
            人数が少ないうちは、1人の返事で割合が大きく動きます。表の人数（話した人・返事の数）も合わせて見てください
          </li>
        </ul>
      </Card>

      {summary.points.length === 0 || summary.aiMean === null || summary.personMean === null ? (
        <Alert>
          直近{days}日で、両方の軸を出せる人（AI と話した人が{MIN_TALKERS}
          人以上で、届いた提案の返事が
          {MIN_DECIDED}件以上）はまだいません。
        </Alert>
      ) : (
        <>
          <Card>
            <h2 className="sr-only">散布図</h2>
            <PopularityScatter
              people={scatter}
              aiMean={summary.aiMean}
              personMean={summary.personMean}
            />
          </Card>

          <Section
            title="AIのほうが高い人"
            lead="AI との会話は楽しまれているのに、本人への「いいね」が少ない人です。AI が本人より盛っている（本人らしくない）おそれがあります。本人らしさ（本人が付けた点）が低いときは、質問票の見直しを勧めることを考えてください。"
          >
            <PeopleTable
              caption="AIのほうが高い人（差の大きい順）"
              points={summary.aiHigher}
              total={summary.aiHigherCount}
            />
          </Section>

          <Section
            title="本人のほうが高い人"
            lead="本人への「いいね」は多いのに、AI との会話が楽しまれていない人です。AI が本人の良さを出せていないおそれがあります。会話の指示を直す材料にしてください。"
          >
            <PeopleTable
              caption="本人のほうが高い人（差の大きい順）"
              points={summary.personHigher}
              total={summary.personHigherCount}
            />
          </Section>

          <details className="space-y-3">
            <summary className="cursor-pointer text-sm font-bold">
              散布図の全員を表で見る（{everyone.length}人・差の大きい順）
            </summary>
            <PeopleTable caption="散布図の全員（差の大きい順）" points={everyone} />
          </details>
        </>
      )}
    </div>
  );
}

function Stat({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div>
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="text-xl font-bold tabular-nums">
        {value}
        {note ? (
          <span className="block text-xs font-normal text-muted [word-break:auto-phrase]">
            {note}
          </span>
        ) : null}
      </dd>
    </div>
  );
}

function Section({ title, lead, children }: { title: string; lead: string; children: ReactNode }) {
  return (
    <section className="space-y-3">
      <div>
        <h2 className="text-lg font-bold">{title}</h2>
        <p className="mt-1 text-sm text-muted">{lead}</p>
      </div>
      {children}
    </section>
  );
}

function fraction(part: number, whole: number, unit: string) {
  return (
    <span className="block text-xs text-muted">
      {part}/{whole}
      {unit}
    </span>
  );
}

/** 利用者の表（名前・2つの軸・差と、見比べるための数）。total を渡すと、出しきれなかった人数も書く */
function PeopleTable({
  caption,
  points,
  total,
}: {
  caption: string;
  points: PopularityPoint[];
  total?: number;
}) {
  if (points.length === 0) {
    return <Alert>当てはまる人はいません。</Alert>;
  }
  const numeric = "whitespace-nowrap px-3 py-2 text-right align-top tabular-nums";
  return (
    <div className="space-y-2">
      <div className="overflow-x-auto rounded-[var(--radius-card)] border border-line bg-surface">
        <table className="w-full min-w-[720px] text-sm">
          <caption className="sr-only">{caption}</caption>
          <thead>
            <tr className="border-b border-line text-left text-xs text-muted">
              <th scope="col" className="px-3 py-2 font-bold">
                名前
              </th>
              <th scope="col" className="whitespace-nowrap px-3 py-2 text-right font-bold">
                AIのモテ
              </th>
              <th scope="col" className="whitespace-nowrap px-3 py-2 text-right font-bold">
                本人のモテ
              </th>
              <th scope="col" className="whitespace-nowrap px-3 py-2 text-right font-bold">
                差
              </th>
              <th scope="col" className="whitespace-nowrap px-3 py-2 text-right font-bold">
                話したあとにいいね
              </th>
              <th scope="col" className="whitespace-nowrap px-3 py-2 text-right font-bold">
                さがすで選ばれた
              </th>
              <th scope="col" className="whitespace-nowrap px-3 py-2 text-right font-bold">
                本マッチング
              </th>
              <th scope="col" className="whitespace-nowrap px-3 py-2 text-right font-bold">
                本人らしさ
              </th>
            </tr>
          </thead>
          <tbody>
            {points.map((p) => (
              <tr key={p.row.user_id} className="border-b border-line last:border-0">
                <th scope="row" className="px-3 py-2 text-left align-top font-bold">
                  <span className="break-all">{p.row.display_name ?? UNNAMED}</span>
                </th>
                <td className={numeric}>
                  {formatRate(p.ai)}
                  {fraction(p.row.ai_enjoyed, p.row.ai_talkers, "人")}
                </td>
                <td className={numeric}>
                  {formatRate(p.person)}
                  {fraction(p.row.received_liked, p.row.received_decided, "件")}
                </td>
                <td className={`${numeric} font-bold`}>{formatGap(p.gap)}</td>
                <td className={numeric}>
                  {p.row.ai_decided > 0 ? formatRate(p.row.ai_liked / p.row.ai_decided) : "－"}
                  {fraction(p.row.ai_liked, p.row.ai_decided, "人")}
                </td>
                <td className={numeric}>{p.row.picked}人</td>
                <td className={numeric}>
                  {p.row.matches}組
                  <span className="block text-xs text-muted">
                    続いた {p.row.matches_continued}組
                  </span>
                </td>
                <td className={numeric}>
                  {p.row.likeness_avg === null ? "－" : p.row.likeness_avg.toFixed(1)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {total !== undefined && total > points.length ? (
        <p className="text-xs text-muted">
          ほか {total - points.length}人（多い順に{GAP_LIST_LIMIT}人まで出しています）
        </p>
      ) : null}
      <p className="text-xs text-muted">
        話したあとにいいね：AI
        と話した人のうち、提案に返事をして「いいね」した人。本マッチングの「続いた」は、お相手から3通以上届いた組。本人らしさは、本人が提案に返事をするときに付けた5段階の平均です。
      </p>
    </div>
  );
}
