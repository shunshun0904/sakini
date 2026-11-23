import { STORAGE_BUCKETS, photoRequired } from "@sakini/shared";
import { Alert } from "@/components/ui/alert";
import { Card, PageTitle } from "@/components/ui/card";
import { requireOperatorPage } from "@/lib/admin-page";
import { ReviewButtons } from "../review-buttons";

export default async function PhotoQueue() {
  const { admin } = await requireOperatorPage();

  const { data: rows, error } = await admin
    .from("photos")
    .select("id, user_id, storage_path, created_at")
    .eq("review_status", "pending")
    .order("created_at")
    .limit(30);
  if (error) throw error;

  const { data: signed } =
    (rows ?? []).length > 0
      ? await admin.storage.from(STORAGE_BUCKETS.photos).createSignedUrls(
          (rows ?? []).map((r) => r.storage_path),
          300,
        )
      : { data: [] };
  const urlByPath = new Map((signed ?? []).map((s) => [s.path, s.signedUrl]));
  const ownerIds = [...new Set((rows ?? []).map((r) => r.user_id))];
  const { data: owners } =
    ownerIds.length > 0
      ? await admin.from("profiles").select("user_id, gender").in("user_id", ownerIds)
      : { data: [] };
  const genderOf = new Map((owners ?? []).map((o) => [o.user_id, o.gender]));

  return (
    <div className="space-y-6">
      <PageTitle
        title="写真の審査"
        lead="本人以外の写真、連絡先や不適切な内容が写っている写真は却下してください。女性は顔写真が必須で、承認されるまでAIマッチングが始まりません。承認された写真だけが相手に表示されます。"
      />
      {(rows ?? []).length === 0 ? (
        <Alert tone="ok">審査待ちはありません。</Alert>
      ) : (
        <ul className="grid grid-cols-1 gap-4">
          {(rows ?? []).map((row) => {
            const url = urlByPath.get(row.storage_path);
            return (
              <li key={row.id}>
                <Card className="space-y-3">
                  {url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={url}
                      alt="審査待ちの写真"
                      className="max-h-80 w-full rounded-xl bg-line object-contain"
                    />
                  ) : null}
                  <p className="break-all text-xs text-muted">利用者ID：{row.user_id}</p>
                  {photoRequired(genderOf.get(row.user_id)) ? (
                    <p className="text-sm font-bold text-brand-strong">
                      女性：顔がはっきり写ったご本人の写真か確認してください
                    </p>
                  ) : null}
                  <ReviewButtons kind="photo" id={row.id} />
                </Card>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
