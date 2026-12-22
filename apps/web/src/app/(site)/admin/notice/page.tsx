import {
  PATHS,
  TERMS_REVISION_NOTICE_DAYS,
  UPCOMING_TERMS_REVISION,
  formatTermsDate,
  termsRevisionNotice,
} from "@sakini/shared";
import { Alert } from "@/components/ui/alert";
import { Card, PageTitle } from "@/components/ui/card";
import { requireOperatorPage } from "@/lib/admin-page";
import { publicEnv } from "@/lib/env";
import { formatDateTime } from "@/lib/format";
import { NoticeActions, NoticeForm } from "./notice-form";

/**
 * 障害と規約の改定などのお知らせ（設計判断 69・255。設計書「障害時：トップ画面とメールで告知する」）。
 * 出すと、終わりにするまでトップとログイン後の画面の上部に出る。メールは押したときだけ、1回送る。
 */
export default async function NoticePage() {
  const { admin } = await requireOperatorPage();
  const [noticesResult, members] = await Promise.all([
    admin
      .from("site_notices")
      .select("id, title, body, created_at, ended_at, emailed_at, emailed_count")
      .order("created_at", { ascending: false })
      .limit(10),
    admin
      .from("profiles")
      .select("user_id", { count: "exact", head: true })
      .in("status", ["active", "paused"]),
  ]);
  if (noticesResult.error) throw noticesResult.error;
  const notices = noticesResult.data ?? [];
  const current = notices.find((n) => n.ended_at === null) ?? null;
  const past = notices.filter((n) => n.ended_at !== null);

  return (
    <div className="space-y-6">
      <PageTitle
        title="お知らせ"
        lead="障害や、規約の改定などのときに出します。出すと、終わりにするまでトップとログイン後の画面の上部に出ます。Supabase 自体が止まっているときは画面に出せないので、運営の SNS などでも知らせてください。"
      />

      {current ? (
        <Card className="space-y-3">
          <p className="text-sm text-muted">いま出しているお知らせ</p>
          <p className="font-bold">{current.title}</p>
          <p className="whitespace-pre-line text-sm">{current.body}</p>
          <p className="text-xs text-muted">{formatDateTime(current.created_at)}から</p>
          <NoticeActions
            id={current.id}
            emailed={
              current.emailed_at ? { at: current.emailed_at, count: current.emailed_count } : null
            }
            recipients={members.count ?? 0}
          />
        </Card>
      ) : (
        <Alert>いまは、お知らせを出していません。</Alert>
      )}

      <Card className="space-y-3">
        <p className="font-bold">新しいお知らせを出す</p>
        {current ? (
          <p className="text-xs text-muted">出すと、いま出しているお知らせは終わります。</p>
        ) : null}
        {UPCOMING_TERMS_REVISION ? (
          <p className="text-sm">
            {formatTermsDate(UPCOMING_TERMS_REVISION.effectiveOn)}
            に規約の改定の予定があります。{TERMS_REVISION_NOTICE_DAYS}
            日前までに、お知らせを出し、「メールで知らせる」も押してください。
          </p>
        ) : null}
        <NoticeForm
          termsDraft={
            UPCOMING_TERMS_REVISION
              ? termsRevisionNotice(
                  UPCOMING_TERMS_REVISION,
                  new URL(PATHS.terms, publicEnv.siteUrl).toString(),
                )
              : null
          }
        />
      </Card>

      {past.length > 0 ? (
        <Card className="space-y-3">
          <p className="font-bold">これまでのお知らせ</p>
          <ol className="space-y-2 text-sm">
            {past.map((n) => (
              <li key={n.id} className="rounded-xl border border-line px-3 py-2">
                <p className="font-bold">{n.title}</p>
                <p className="text-xs text-muted">
                  {formatDateTime(n.created_at)}〜{n.ended_at ? formatDateTime(n.ended_at) : ""}
                  {n.emailed_at ? `・メール ${n.emailed_count ?? "—"}人` : ""}
                </p>
              </li>
            ))}
          </ol>
        </Card>
      ) : null}
    </div>
  );
}
