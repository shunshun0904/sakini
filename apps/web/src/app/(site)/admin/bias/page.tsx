import { Card, PageTitle } from "@/components/ui/card";
import { BIAS_FLAG_GAP, BIAS_MIN_JUDGED, biasTables, type BiasGroup } from "@/lib/admin-bias";
import { requireOperatorPage } from "@/lib/admin-page";

/** 見る期間（日） */
const DAYS = 30;

function percent(value: number | null): string {
  return value === null ? "—" : `${Math.round(value * 100)}%`;
}

function decimal(value: number | null, digits = 2): string {
  return value === null ? "—" : value.toFixed(digits);
}

/**
 * 判定と紹介の偏り（設計判断 95）：直近30日に、お相手の AI に判定された側の性別・年代・地方ごとの、
 * OK の割合・点数の平均と、1人あたりの紹介の数。全体との差が大きい組を目立たせる。
 * 偏りがあれば、評価セットで同じ条件の組を作って確かめ、判定の指示を見直す
 */
export default async function AdminBiasPage() {
  const { admin } = await requireOperatorPage();
  const { data, error } = await admin.rpc("admin_judgment_bias", { p_days: DAYS });
  if (error) throw error;
  const { overall, tables } = biasTables(data ?? []);

  return (
    <div className="space-y-6">
      <PageTitle
        title="判定の偏り"
        lead={`直近${DAYS}日に、お相手の AI に判定された側の性別・年代・地方ごとに、OK の割合・点数の平均と、1人あたりの紹介の数を出します。判定が${BIAS_MIN_JUDGED}件以上あり、OK の割合が全体と${Math.round(BIAS_FLAG_GAP * 100)}ポイント以上違う組に印を付けます。好みや居住地の条件による差も含むので、印は「確かめる」きっかけです。`}
      />
      <Card className="text-sm">
        全体：判定 {overall.judged}件・OK {percent(overall.okRate)}・点数の平均{" "}
        {decimal(overall.avgScore)}・利用中 {overall.members}人・紹介 {overall.proposals}
        件（1人あたり {decimal(overall.perMember, 1)}）
      </Card>
      {tables.map((table) => (
        <section key={table.dimension} className="space-y-2">
          <h2 className="text-lg font-bold">{table.dimension}</h2>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[34rem] text-left text-sm">
              <thead className="text-xs text-muted">
                <tr>
                  <th className="py-1 pr-3 font-normal">{table.dimension}</th>
                  <th className="py-1 pr-3 font-normal">判定</th>
                  <th className="py-1 pr-3 font-normal">OK の割合</th>
                  <th className="py-1 pr-3 font-normal">点数の平均</th>
                  <th className="py-1 pr-3 font-normal">利用中</th>
                  <th className="py-1 pr-3 font-normal">紹介（1人あたり）</th>
                </tr>
              </thead>
              <tbody>
                {table.groups.map((g) => (
                  <GroupRow key={g.label} group={g} />
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ))}
    </div>
  );
}

function GroupRow({ group }: { group: BiasGroup }) {
  return (
    <tr className={`border-t border-line ${group.flagged ? "bg-warn-soft" : ""}`}>
      <th scope="row" className="py-1.5 pr-3 font-bold">
        {group.label}
        {group.flagged ? <span className="ml-1 text-xs text-warn">差が大きい</span> : null}
      </th>
      <td className="py-1.5 pr-3">{group.judged}</td>
      <td className="py-1.5 pr-3">{percent(group.okRate)}</td>
      <td className="py-1.5 pr-3">{decimal(group.avgScore)}</td>
      <td className="py-1.5 pr-3">{group.members}</td>
      <td className="py-1.5 pr-3">
        {group.proposals}（{decimal(group.perMember, 1)}）
      </td>
    </tr>
  );
}
