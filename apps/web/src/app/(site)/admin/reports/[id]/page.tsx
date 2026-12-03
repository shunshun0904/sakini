import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import {
  MODERATION_ACTION_LABELS,
  PROFILE_STATUS_LABELS,
  REVIEW_STATUS_LABELS,
  STORAGE_BUCKETS,
  isUrgentReport,
  reportCategoryShortLabel,
  type ModerationAction,
} from "@sakini/shared";
import { Alert } from "@/components/ui/alert";
import { Card, PageTitle } from "@/components/ui/card";
import { requireOperatorPage } from "@/lib/admin-page";
import { formatDateTime } from "@/lib/format";
import { ModerationButton } from "../../moderation-button";
import { ResolveButtons } from "./resolve-buttons";
import { recordOperatorAction } from "@/lib/audit";

/**
 * 通報の詳細。人間同士のメッセージは、通報に付けられたマッチのものだけを表示する
 * （設計書「運営が中身を見るのは通報時に限る」）。
 * 通報された人のメッセージ・写真・ニックネームを非表示にでき、その記録も見られる（設計判断 65）。
 */
export default async function ReportDetailPage(props: PageProps<"/admin/reports/[id]">) {
  const { admin, operator } = await requireOperatorPage();
  const { id } = await props.params;
  if (!z.uuid().safeParse(id).success) notFound();

  const { data: report, error } = await admin
    .from("reports")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  if (error) throw error;
  if (!report) notFound();
  // 通報（付けられたメッセージを含む）を見たことを残す（設計判断 85）
  await recordOperatorAction(admin, operator.id, {
    action: "view_report",
    targetType: "report",
    targetId: report.id,
    targetUserId: report.reported_id,
    detail: { category: report.category },
  });

  const [profilesResult, openResult, messagesResult, sessionResult, photosResult, actionsResult] =
    await Promise.all([
      admin
        .from("profiles")
        .select("user_id, display_name, status, age_verified_at, reverification_requested_at")
        .in("user_id", [report.reporter_id, report.reported_id]),
      admin
        .from("reports")
        .select("id", { count: "exact", head: true })
        .eq("reported_id", report.reported_id)
        .eq("status", "open"),
      report.match_id
        ? admin
            .from("messages")
            .select("id, sender_id, body, created_at, hidden_at")
            .eq("match_id", report.match_id)
            .order("created_at")
            .limit(500)
        : Promise.resolve({ data: null, error: null }),
      admin
        .from("agent_sessions")
        .select("id")
        .or(
          `and(user_a.eq.${report.reporter_id},user_b.eq.${report.reported_id}),and(user_a.eq.${report.reported_id},user_b.eq.${report.reporter_id})`,
        )
        .maybeSingle(),
      // 通報された人の写真（審査の状態によらず、すべて）
      admin
        .from("photos")
        .select("id, storage_path, review_status, reject_reason")
        .eq("user_id", report.reported_id)
        .order("sort_order")
        .order("created_at"),
      // 通報された人への、これまでの運営の対応の記録（非表示・本人確認のやり直し）
      admin
        .from("moderation_actions")
        .select("id, action, reason, report_id, created_at")
        .eq("target_user_id", report.reported_id)
        .order("created_at", { ascending: false })
        .limit(50),
    ]);
  if (profilesResult.error) throw profilesResult.error;
  if (messagesResult.error) throw messagesResult.error;
  if (photosResult.error) throw photosResult.error;
  if (actionsResult.error) throw actionsResult.error;

  const messages = messagesResult.data ?? [];
  const photos = photosResult.data ?? [];
  const hiddenIds = messages.filter((m) => m.hidden_at !== null).map((m) => m.id);
  const [originalsResult, signedResult] = await Promise.all([
    // 非表示にしたメッセージの元の本文（運営だけが見る）
    hiddenIds.length > 0
      ? admin
          .from("hidden_messages")
          .select("message_id, original_body")
          .in("message_id", hiddenIds)
      : Promise.resolve({ data: [], error: null }),
    photos.length > 0
      ? admin.storage.from(STORAGE_BUCKETS.photos).createSignedUrls(
          photos.map((p) => p.storage_path),
          300,
        )
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (originalsResult.error) throw originalsResult.error;
  const originals = new Map(
    (originalsResult.data ?? []).map((o) => [o.message_id, o.original_body]),
  );
  const photoUrls = new Map((signedResult.data ?? []).map((s) => [s.path, s.signedUrl]));

  const profiles = new Map((profilesResult.data ?? []).map((p) => [p.user_id, p]));
  const reporter = profiles.get(report.reporter_id);
  const reported = profiles.get(report.reported_id);
  const reportedName = reported?.display_name ?? "（未設定）";

  return (
    <div className="space-y-6">
      <PageTitle title={`${reportedName}さんへの通報`} lead={formatDateTime(report.created_at)} />

      <Card className="space-y-3">
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
          <dt className="text-muted">通報された人</dt>
          <dd>
            {reportedName}（{reported ? PROFILE_STATUS_LABELS[reported.status] : "退会済み"}）
            <span className="block break-all text-xs text-muted">{report.reported_id}</span>
          </dd>
          <dt className="text-muted">通報した人</dt>
          <dd>
            {reporter?.display_name ?? "（未設定）"}
            <span className="block break-all text-xs text-muted">{report.reporter_id}</span>
          </dd>
          <dt className="text-muted">未対応の通報</dt>
          <dd>{openResult.count ?? 0}件（この人への通報）</dd>
          <dt className="text-muted">種類</dt>
          <dd className="font-bold">{reportCategoryShortLabel(report.category)}</dd>
        </dl>
        {report.status === "open" && isUrgentReport(report.category) ? (
          <Alert tone="danger" title="18歳未満の疑い（至急）">
            この人は、この通報に対応するまで日次バッチの対象から外れています。年齢確認の書類と自撮りの画像は審査の時点で消しているため、見られません。写真とメッセージを確かめ、18歳未満と確かめたら利用停止にしてください。確かめきれないときは、下の「本人確認のやり直しを頼む」で書類と自撮りを出し直してもらい、年齢確認の審査で確かめてください（設計判断
            177）。
          </Alert>
        ) : null}
        <div>
          <p className="text-sm font-bold">くわしい内容</p>
          <p className="whitespace-pre-line text-sm">{report.reason ?? "（書かれていません）"}</p>
        </div>
        {sessionResult.data ? (
          <Link href={`/admin/sessions/${sessionResult.data.id}`} className="text-sm underline">
            2人のエージェントの会話ログを見る
          </Link>
        ) : null}
      </Card>

      {report.match_id ? (
        <Card className="space-y-3">
          <div>
            <p className="font-bold">通報に付けられた本マッチングのメッセージ</p>
            <p className="text-xs text-muted">
              非表示にすると、2人の画面では「このメッセージは運営が非表示にしました」に置き換わります。元の本文は運営だけが見られ、元に戻せます。
            </p>
          </div>
          {messages.length === 0 ? (
            <p className="text-sm text-muted">メッセージはありません。</p>
          ) : (
            <ol className="space-y-2 text-sm">
              {messages.map((m) => {
                const hidden = m.hidden_at !== null;
                return (
                  <li
                    key={m.id}
                    className={`space-y-1 rounded-xl border px-3 py-2 ${hidden ? "border-dashed border-danger/40" : "border-line"}`}
                  >
                    <p className="text-xs text-muted">
                      {profiles.get(m.sender_id)?.display_name ?? "（未設定）"}・
                      {formatDateTime(m.created_at)}
                      {hidden ? <span className="ml-2 font-bold text-danger">非表示中</span> : null}
                    </p>
                    <p className="whitespace-pre-wrap break-words">
                      {hidden ? (originals.get(m.id) ?? m.body) : m.body}
                    </p>
                    <ModerationButton
                      action={hidden ? "restore_message" : "hide_message"}
                      targetId={m.id}
                      reportId={report.id}
                      label={hidden ? "元に戻す" : "非表示にする"}
                    />
                  </li>
                );
              })}
            </ol>
          )}
        </Card>
      ) : null}

      <Card className="space-y-3">
        <div>
          <p className="font-bold">{reportedName}さんの写真</p>
          <p className="text-xs text-muted">
            非表示にすると審査の状態が「却下」になり、お相手に表示されなくなります。本人にはメールで知らせます。
          </p>
        </div>
        {photos.length === 0 ? (
          <p className="text-sm text-muted">写真はありません。</p>
        ) : (
          <ul className="grid grid-cols-2 gap-3">
            {photos.map((photo) => {
              const url = photoUrls.get(photo.storage_path);
              const rejected = photo.review_status === "rejected";
              return (
                <li key={photo.id} className="space-y-2">
                  {url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={url}
                      alt={`${reportedName}さんの写真`}
                      className={`aspect-square w-full rounded-xl bg-line object-cover ${rejected ? "opacity-50" : ""}`}
                    />
                  ) : null}
                  <p className="text-xs text-muted">
                    {REVIEW_STATUS_LABELS[photo.review_status]}
                    {rejected && photo.reject_reason ? `（${photo.reject_reason}）` : null}
                  </p>
                  {rejected ? null : (
                    <ModerationButton
                      action="hide_photo"
                      targetId={photo.id}
                      reportId={report.id}
                      label="非表示にする"
                      confirm="この写真を非表示にします。本人にはメールで知らせます（非表示にした写真は、本人が登録し直すまで戻せません）。"
                    />
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      <Card className="space-y-3">
        <div>
          <p className="font-bold">本人確認のやり直し</p>
          <p className="text-xs text-muted">
            写真がご本人のものか疑わしいとき（なりすましの通報など）や、18歳未満の疑いを確かめきれないときに頼みます（設計判断
            83・177）。本人にメールで知らせ、年齢確認（書類と指定のポーズの自撮り）を出し直してもらいます。「年齢確認の審査」で、新しい書類と自撮り、プロフィールの写真を見比べてください。承認するまで、AIマッチングとメッセージはお休みになります。
          </p>
        </div>
        {reported?.reverification_requested_at ? (
          <Alert tone="info" title="本人確認のやり直しを頼んでいます">
            {formatDateTime(reported.reverification_requested_at)}
            に頼みました。出し直されると「年齢確認の審査」に出ます。
          </Alert>
        ) : reported?.age_verified_at && reported.status !== "banned" ? (
          <ModerationButton
            action="request_reverification"
            targetId={report.reported_id}
            reportId={report.id}
            label="本人確認のやり直しを頼む"
            confirm={`${reportedName}さんに、本人確認のやり直しを頼みます。本人にメールで知らせ、出し直したものを運営が承認するまで、AIマッチングとメッセージはお休みになります。`}
          />
        ) : (
          <p className="text-sm text-muted">
            年齢確認がまだ承認されていない人や、利用停止中の人には頼めません。
          </p>
        )}
      </Card>

      <Card className="space-y-3">
        <div>
          <p className="font-bold">ニックネーム</p>
          <p className="text-sm">{reported?.display_name ?? "（未設定）"}</p>
        </div>
        {reported?.display_name ? (
          <ModerationButton
            action="reset_display_name"
            targetId={report.reported_id}
            reportId={report.id}
            label="ニックネームを初期化する"
            confirm={`「${reported.display_name}」を消します。新しいニックネームを登録するまで、お相手の画面では「お相手」と表示されます。本人にはメールで知らせ、あなたのAIは夜のバッチで作り直します。`}
          />
        ) : null}
      </Card>

      <Card className="space-y-3">
        <p className="font-bold">{reportedName}さんへの対応の記録</p>
        {(actionsResult.data ?? []).length === 0 ? (
          <p className="text-sm text-muted">まだありません。</p>
        ) : (
          <ol className="space-y-2 text-sm">
            {(actionsResult.data ?? []).map((a) => (
              <li key={a.id} className="rounded-xl border border-line px-3 py-2">
                <p className="font-bold">
                  {MODERATION_ACTION_LABELS[a.action as ModerationAction] ?? a.action}
                </p>
                <p className="text-xs text-muted">
                  {formatDateTime(a.created_at)}・{a.reason}
                  {a.report_id === report.id ? "（この通報）" : null}
                </p>
              </li>
            ))}
          </ol>
        )}
      </Card>

      {report.status === "open" ? (
        <ResolveButtons reportId={report.id} reportedName={reportedName} />
      ) : (
        <Alert
          tone="ok"
          title={report.status === "resolved" ? "対応済み" : "問題なしとして閉じました"}
        >
          {report.resolved_at ? formatDateTime(report.resolved_at) : null}
        </Alert>
      )}
      <Link href="/admin/reports" className="inline-block text-sm underline">
        通報の一覧へ戻る
      </Link>
    </div>
  );
}
