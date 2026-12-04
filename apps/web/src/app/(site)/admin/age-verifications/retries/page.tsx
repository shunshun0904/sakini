import Link from "next/link";
import {
  AGE_RETRY_RESETTABLE_STATUSES,
  PROFILE_STATUS_LABELS,
  isBlockingAgeRejection,
} from "@sakini/shared";
import { Alert } from "@/components/ui/alert";
import { Card, PageTitle } from "@/components/ui/card";
import { requireOperatorPage } from "@/lib/admin-page";
import { formatDateTime } from "@/lib/format";
import { RetryResetButton } from "./retry-reset-button";

/** 新しい却下から、この件数の中で上限に届いたままの人を探す（PostgREST の1回の上限と同じ） */
const RECENT_REJECTIONS = 1000;

/**
 * 出し直しの上限に届いた人（設計判断 80・177）。年齢確認の却下が上限に届くと、本人は画面から出し直せず、
 * メールと画面でお問い合わせへ案内される。運営はお問い合わせで撮り方を伝え、本人の書類で出し直せそうなら、
 * ここで回数を戻す（それより前の却下は数えない）。他人の書類が疑わしいときは戻さず、利用停止を考える。
 * 同じ人の登録（すでに登録されている・利用停止の人と同じ）として却下した人も、上限を待たずにここに出る
 * （設計判断 188）。手順は docs/review-guide.md
 */
export default async function AgeRetriesPage() {
  const { admin } = await requireOperatorPage();

  const { data: rejected, error } = await admin
    .from("age_verifications")
    .select("user_id, reviewed_at, reject_reason")
    .eq("status", "rejected")
    .order("reviewed_at", { ascending: false })
    .limit(RECENT_REJECTIONS);
  if (error) throw error;

  // 利用者ごとの、いちばん新しい却下
  const latestByUser = new Map<string, { reviewedAt: string | null; reason: string | null }>();
  for (const row of rejected ?? []) {
    if (!latestByUser.has(row.user_id)) {
      latestByUser.set(row.user_id, { reviewedAt: row.reviewed_at, reason: row.reject_reason });
    }
  }
  const candidateIds = [...latestByUser.keys()];
  const { data: retries, error: retryError } =
    candidateIds.length > 0
      ? await admin.rpc("age_verification_retries", { p_user_ids: candidateIds })
      : { data: [], error: null };
  if (retryError) throw retryError;
  const blocked = (retries ?? []).filter((r) => r.blocked);

  const blockedIds = blocked.map((r) => r.user_id);
  const { data: profiles, error: profileError } =
    blockedIds.length > 0
      ? await admin
          .from("profiles")
          .select("user_id, display_name, status")
          .in("user_id", blockedIds)
      : { data: [], error: null };
  if (profileError) throw profileError;
  const profileById = new Map((profiles ?? []).map((p) => [p.user_id, p]));

  // 年齢確認を出せる状態の人だけ（利用停止・退会・待機中の人は戻さない）。新しく却下された順
  const people = blocked
    .flatMap((r) => {
      const profile = profileById.get(r.user_id);
      const latest = latestByUser.get(r.user_id);
      if (!profile || !latest || !AGE_RETRY_RESETTABLE_STATUSES.includes(profile.status)) {
        return [];
      }
      return [{ ...r, profile, latest }];
    })
    .sort((a, b) => (b.latest.reviewedAt ?? "").localeCompare(a.latest.reviewedAt ?? ""));

  return (
    <div className="space-y-6">
      <PageTitle
        title="出し直しの上限に届いた人"
        lead="年齢確認の却下が上限に届くと、本人は画面から出し直せず、お問い合わせへ案内されます。お問い合わせで却下の理由と撮り方を伝え、本人の書類で出し直せそうなときだけ回数を戻してください（それより前の却下は数えなくなります）。他人の書類を試している疑いがあるときは戻さず、利用停止を考えてください。同じ人の登録として却下した人も、回数の上限を待たずにここに出ます。前のアカウントの人とは別の人だと分かったときだけ戻してください。"
      />
      <p className="text-sm">
        <Link href="/admin/age-verifications" className="font-bold text-brand-strong underline">
          年齢確認の審査へ戻る
        </Link>
      </p>
      {people.length === 0 ? (
        <Alert tone="ok">上限に届いた人はいません。</Alert>
      ) : (
        <ul className="space-y-4">
          {people.map((person) => (
            <li key={person.user_id}>
              <Card className="space-y-3">
                <dl className="grid grid-cols-[7rem_1fr] gap-x-3 gap-y-1 text-sm">
                  <dt className="text-muted">ニックネーム</dt>
                  <dd>{person.profile.display_name ?? "（未設定）"}</dd>
                  <dt className="text-muted">状態</dt>
                  <dd>{PROFILE_STATUS_LABELS[person.profile.status]}</dd>
                  <dt className="text-muted">却下</dt>
                  <dd>
                    {person.rejections}回（上限{person.max_rejections}回）
                    {isBlockingAgeRejection(person.latest.reason)
                      ? "・同じ人の登録として却下したので、上限の前に止めています"
                      : ""}
                  </dd>
                  <dt className="text-muted">最後の却下</dt>
                  <dd>
                    {person.latest.reviewedAt ? formatDateTime(person.latest.reviewedAt) : "—"}
                    {person.latest.reason ? `・${person.latest.reason}` : ""}
                  </dd>
                  <dt className="text-muted">利用者ID</dt>
                  <dd className="break-all text-xs">{person.user_id}</dd>
                </dl>
                <RetryResetButton
                  userId={person.user_id}
                  name={person.profile.display_name ?? "この人"}
                />
              </Card>
            </li>
          ))}
        </ul>
      )}
      <p className="text-xs text-muted">
        お問い合わせのメールの「ログイン中の利用者ID」と見比べてください。新しい却下{" "}
        {RECENT_REJECTIONS}
        件の中から探しています。
      </p>
    </div>
  );
}
