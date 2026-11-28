import { Card, PageTitle } from "@/components/ui/card";
import { requireOperatorPage } from "@/lib/admin-page";
import {
  BETA_READINESS,
  summarizeReadiness,
  type GenderCounts,
  type ReadinessProfile,
  type StageCounts,
} from "@/lib/beta-readiness";

/** 1回に読む行数（Supabase の API が1回に返す行の上限） */
const PAGE_SIZE = 1000;

/** 上限を超える行数でも、PAGE_SIZE ずつ続けて読む */
async function readAll<T>(
  read: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>,
): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await read(from, from + PAGE_SIZE - 1);
    if (error) throw error;
    rows.push(...(data ?? []));
    if (!data || data.length < PAGE_SIZE) return rows;
  }
}

const number = (value: number) => value.toLocaleString("ja-JP");

/** 女性の割合（%）。年齢確認まで済んだ人がいなければ「—」 */
function share(counts: GenderCounts): string {
  return counts.total > 0 ? `${Math.round((counts.female / counts.total) * 1000) / 10}%` : "—";
}

function Meter({ label, value, max }: { label: string; value: number; max: number }) {
  const percent = Math.min(100, Math.round((value / max) * 100));
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={Math.min(value, max)}
      className="h-2.5 overflow-hidden rounded-full bg-brand-soft"
    >
      <div className="h-full rounded-full bg-brand" style={{ width: `${Math.max(percent, 2)}%` }} />
    </div>
  );
}

const CELL = "whitespace-nowrap px-3 py-2 text-right tabular-nums";

/** 段ごとの人数（登録・質問票まで・年齢確認まで × 性別） */
function StageTable({ counts, area }: { counts: StageCounts; area: string }) {
  const rows = [
    { label: "登録した人", counts: counts.registered },
    { label: "質問票まで答えた人", counts: counts.questionnaire },
    { label: "年齢確認まで済んだ人", counts: counts.verified },
  ];
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[400px] text-sm">
        <caption className="px-3 pt-1 text-left text-sm font-bold">{area}</caption>
        <thead>
          <tr className="border-b border-line text-left text-xs text-muted">
            <th scope="col" className="px-3 py-2 font-bold">
              段
            </th>
            <th scope="col" className={`${CELL} font-bold`}>
              女性
            </th>
            <th scope="col" className={`${CELL} font-bold`}>
              男性
            </th>
            <th scope="col" className={`${CELL} font-bold`}>
              その他
            </th>
            <th scope="col" className={`${CELL} font-bold`}>
              未回答
            </th>
            <th scope="col" className={`${CELL} font-bold`}>
              計
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.label} className="border-b border-line last:border-0">
              <th scope="row" className="px-3 py-2 text-left font-bold">
                {row.label}
              </th>
              <td className={CELL}>{number(row.counts.female)}</td>
              <td className={CELL}>{number(row.counts.male)}</td>
              <td className={CELL}>{number(row.counts.other)}</td>
              <td className={CELL}>{number(row.counts.unknown)}</td>
              <td className={`${CELL} font-bold`}>{number(row.counts.total)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function AreaRow({
  name,
  counts,
  strong,
}: {
  name: string;
  counts: StageCounts;
  strong?: boolean;
}) {
  const v = counts.verified;
  return (
    <tr className={`border-b border-line last:border-0 ${strong ? "" : "text-muted"}`}>
      <th
        scope="row"
        className={`px-3 py-2 text-left ${strong ? "font-bold" : "pl-6 font-normal"}`}
      >
        {name}
      </th>
      <td className={CELL}>{number(v.female)}</td>
      <td className={CELL}>{number(v.male)}</td>
      <td className={CELL}>{number(v.other)}</td>
      <td className={`${CELL} font-bold`}>{number(v.total)}</td>
      <td className={CELL}>{share(v)}</td>
      <td className={CELL}>{number(counts.questionnaire.total)}</td>
      <td className={CELL}>{number(counts.registered.total)}</td>
    </tr>
  );
}

/**
 * β版の達成度：β版を始める目安（首都圏で年齢確認まで済んだ人 200人・うち女性4割。目標300人）に、
 * どこまで近づいたかと、地域・性別ごとの人数（設計判断 138・142）。事前登録の集客を見るための画面
 */
export default async function BetaReadinessPage() {
  const { admin } = await requireOperatorPage();
  const [review, profiles] = await Promise.all([
    readAll((from, to) =>
      admin.from("review_accounts").select("user_id").order("user_id").range(from, to),
    ),
    readAll<ReadinessProfile>((from, to) =>
      admin
        .from("profiles")
        .select("user_id, gender, prefecture, questionnaire_completed_at, age_verified_at")
        .not("status", "in", "(banned,deleted)")
        .order("user_id")
        .range(from, to),
    ),
  ]);
  const summary = summarizeReadiness(profiles, new Set(review.map((r) => r.user_id)));
  const { area, minimum, target, femaleSharePercent } = BETA_READINESS;
  const verified = summary.launchArea.verified;
  const nationwide = summary.counts.verified;

  return (
    <div className="space-y-6">
      <PageTitle
        title="β版の達成度"
        lead={`${area.label}で年齢確認まで済んだ人が${number(minimum)}人、うち女性が${femaleSharePercent}%になったら、β版を始める目安です（目標は${number(target)}人）。β版は${area.name}から始め、ほかの地域は待機にして、人が集まった地域から広げます。退会・利用停止の人と、審査用・挙動テスト用のアカウントは数えません。`}
      />

      <Card className="space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-3">
          <h2 className="font-bold">β版を始める目安まで</h2>
          <span
            className={`rounded-full px-3 py-1 text-xs font-bold ${summary.ready ? "bg-brand text-white" : "bg-brand-soft text-brand-strong"}`}
          >
            {summary.ready ? "目安に届きました" : "まだ届いていません"}
          </span>
        </div>
        <div className="space-y-2">
          <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
            <span>{area.name}で年齢確認まで済んだ人</span>
            <span className="tabular-nums">
              <strong className="text-lg">{number(verified.total)}</strong> / {number(minimum)}
              人（目標 {number(target)}人）
            </span>
          </div>
          <Meter
            label={`${area.name}で年齢確認まで済んだ人`}
            value={verified.total}
            max={minimum}
          />
          {summary.remainingToMinimum > 0 ? (
            <p className="text-xs text-muted">あと{number(summary.remainingToMinimum)}人です。</p>
          ) : null}
        </div>
        <div className="space-y-2">
          <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
            <span>そのうち女性の割合</span>
            <span className="tabular-nums">
              <strong className="text-lg">{share(verified)}</strong>（目安 {femaleSharePercent}%）
            </span>
          </div>
          <Meter
            label="女性の割合"
            value={summary.femaleSharePercent ?? 0}
            max={femaleSharePercent}
          />
          {summary.femaleNeeded > 0 ? (
            <p className="text-xs text-muted">
              今の人数のまま{femaleSharePercent}%にするには、女性があと
              {number(summary.femaleNeeded)}
              人必要です。
            </p>
          ) : null}
        </div>
        <p className="border-t border-line pt-3 text-sm text-muted">
          全国では、年齢確認まで済んだ人が
          <strong className="mx-1 tabular-nums text-ink">{number(nationwide.total)}人</strong>
          （うち女性 {share(nationwide)}）です。
        </p>
      </Card>

      <Card className="space-y-3">
        <h2 className="font-bold">登録から年齢確認まで</h2>
        <StageTable counts={summary.launchArea} area={area.label} />
        <StageTable counts={summary.counts} area="全国" />
        <p className="text-xs text-muted">
          性別をまだ答えていない人は「未回答」に入ります。質問票の途中で止まっている人が多ければ、質問票の案内を、
          年齢確認の前で止まっている人が多ければ、年齢確認の案内を見直します。
        </p>
      </Card>

      <div className="overflow-x-auto rounded-[var(--radius-card)] border border-line bg-surface">
        <table className="w-full min-w-[640px] text-sm">
          <caption className="px-3 pt-3 text-left font-bold">
            地域ごとの人数（地方と都道府県。登録がない都道府県は省きます）
          </caption>
          <thead>
            <tr className="border-b border-line text-left text-xs text-muted">
              <th scope="col" className="px-3 py-2 font-bold">
                地域
              </th>
              <th scope="col" className={`${CELL} font-bold`}>
                年齢確認：女性
              </th>
              <th scope="col" className={`${CELL} font-bold`}>
                男性
              </th>
              <th scope="col" className={`${CELL} font-bold`}>
                その他
              </th>
              <th scope="col" className={`${CELL} font-bold`}>
                計
              </th>
              <th scope="col" className={`${CELL} font-bold`}>
                女性の割合
              </th>
              <th scope="col" className={`${CELL} font-bold`}>
                質問票まで
              </th>
              <th scope="col" className={`${CELL} font-bold`}>
                登録
              </th>
            </tr>
          </thead>
          <tbody>
            <AreaRow name={`${area.name}（1都3県）`} counts={summary.launchArea} strong />
            {summary.regions.flatMap((region) => [
              <AreaRow key={region.code} name={region.name} counts={region.counts} strong />,
              ...region.prefectures.map((prefecture) => (
                <AreaRow key={prefecture.code} name={prefecture.name} counts={prefecture.counts} />
              )),
            ])}
            {summary.noArea.registered.total > 0 ? (
              <AreaRow name="居住地がまだの人" counts={summary.noArea} strong />
            ) : null}
          </tbody>
        </table>
      </div>
    </div>
  );
}
