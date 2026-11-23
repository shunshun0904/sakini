import { PREFECTURES, prefectureName } from "@sakini/shared";
import { Card, PageTitle } from "@/components/ui/card";
import { requireOperatorPage } from "@/lib/admin-page";
import { AreasForm } from "./areas-form";

export default async function AreasPage() {
  const { admin } = await requireOperatorPage();

  const [{ data: setting }, { data: waitlisted }] = await Promise.all([
    admin
      .from("service_settings")
      .select("value, updated_at")
      .eq("key", "service_area_prefectures")
      .maybeSingle(),
    admin.from("profiles").select("prefecture").eq("status", "waitlisted"),
  ]);
  const current = Array.isArray(setting?.value) ? (setting.value as string[]) : [];

  const waitCounts = new Map<string, number>();
  for (const row of waitlisted ?? []) {
    if (row.prefecture) waitCounts.set(row.prefecture, (waitCounts.get(row.prefecture) ?? 0) + 1);
  }
  const ranking = [...waitCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10);

  return (
    <div className="space-y-6">
      <PageTitle
        title="提供エリア"
        lead="提供エリアを広げると、そのエリアの待機リストの利用者にメールで知らせ、手続きを再開できるようにします。"
      />
      <Card>
        <h2 className="font-bold">待機リストの多い地域</h2>
        {ranking.length === 0 ? (
          <p className="mt-1 text-sm text-muted">待機リストはありません。</p>
        ) : (
          <ol className="mt-2 space-y-1 text-sm">
            {ranking.map(([code, count]) => (
              <li key={code} className="flex justify-between">
                <span>{prefectureName(code)}</span>
                <span className="font-bold">{count}人</span>
              </li>
            ))}
          </ol>
        )}
      </Card>
      <AreasForm
        prefectures={PREFECTURES.map((p) => ({ code: p.code, name: p.name }))}
        initial={current}
      />
    </div>
  );
}
