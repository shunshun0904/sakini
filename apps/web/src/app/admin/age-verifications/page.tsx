import {
  MINIMUM_AGE,
  STORAGE_BUCKETS,
  calculateAge,
  documentTypeLabel,
  prefectureName,
} from "@sakini/shared";
import { Alert } from "@/components/ui/alert";
import { Card, PageTitle } from "@/components/ui/card";
import { requireOperatorPage } from "@/lib/admin-page";
import { ReviewButtons } from "../review-buttons";

/** 署名URLの有効期間（秒）。身分証の画像は短くする */
const SIGNED_URL_TTL = 120;

export default async function AgeVerificationQueue() {
  const { admin } = await requireOperatorPage();

  const { data: rows, error } = await admin
    .from("age_verifications")
    .select("id, user_id, document_type, storage_path, created_at")
    .eq("status", "pending")
    .order("created_at")
    .limit(20);
  if (error) throw error;

  const userIds = (rows ?? []).map((r) => r.user_id);
  const { data: profiles } =
    userIds.length > 0
      ? await admin
          .from("profiles")
          .select("user_id, birth_date, prefecture, display_name")
          .in("user_id", userIds)
      : { data: [] };
  const profileById = new Map((profiles ?? []).map((p) => [p.user_id, p]));

  const paths = (rows ?? []).map((r) => r.storage_path).filter((p): p is string => Boolean(p));
  const { data: signed } =
    paths.length > 0
      ? await admin.storage
          .from(STORAGE_BUCKETS.idDocuments)
          .createSignedUrls(paths, SIGNED_URL_TTL)
      : { data: [] };
  const urlByPath = new Map((signed ?? []).map((s) => [s.path, s.signedUrl]));

  return (
    <div className="space-y-6">
      <PageTitle
        title="年齢確認の審査"
        lead={`書類の生年月日と申告の生年月日が一致し、${MINIMUM_AGE}歳以上であることを確かめてください。審査が済むと画像は削除されます。`}
      />
      {(rows ?? []).length === 0 ? (
        <Alert tone="ok">審査待ちはありません。</Alert>
      ) : (
        <ul className="space-y-4">
          {(rows ?? []).map((row) => {
            const profile = profileById.get(row.user_id);
            const url = row.storage_path ? urlByPath.get(row.storage_path) : undefined;
            const age = profile?.birth_date ? calculateAge(profile.birth_date) : null;
            return (
              <li key={row.id}>
                <Card className="space-y-4">
                  <dl className="grid grid-cols-[7rem_1fr] gap-x-3 gap-y-1 text-sm">
                    <dt className="text-muted">申請日時</dt>
                    <dd>
                      {new Intl.DateTimeFormat("ja-JP", {
                        dateStyle: "medium",
                        timeStyle: "short",
                        timeZone: "Asia/Tokyo",
                      }).format(new Date(row.created_at))}
                    </dd>
                    <dt className="text-muted">書類</dt>
                    <dd>{documentTypeLabel(row.document_type)}</dd>
                    <dt className="text-muted">申告の生年月日</dt>
                    <dd className="font-bold">
                      {profile?.birth_date ?? "未入力"}
                      {age !== null ? `（${age}歳）` : ""}
                    </dd>
                    <dt className="text-muted">居住地</dt>
                    <dd>{prefectureName(profile?.prefecture) ?? "—"}</dd>
                    <dt className="text-muted">利用者ID</dt>
                    <dd className="break-all text-xs">{row.user_id}</dd>
                  </dl>
                  {age !== null && age < MINIMUM_AGE ? (
                    <Alert tone="danger">
                      申告の生年月日では{MINIMUM_AGE}歳未満です。承認できません。
                    </Alert>
                  ) : null}
                  {url ? (
                    <a href={url} target="_blank" rel="noreferrer" className="block">
                      {/* 署名URLの画像は最適化サーバーを通さない */}
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={url}
                        alt="提出された書類"
                        className="max-h-80 w-full rounded-xl bg-line object-contain"
                      />
                    </a>
                  ) : (
                    <Alert tone="warn">画像が見つかりません。</Alert>
                  )}
                  <ReviewButtons kind="age" id={row.id} />
                </Card>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
