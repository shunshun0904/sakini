import { formatDateTime } from "@/lib/format";
import { getSiteNotice } from "@/lib/site-notice";

/**
 * 障害などのお知らせ（設計判断 69）。運営が終わりにするまで、案内の画面とアプリの画面の上部に出す。
 */
export async function SiteNotice() {
  const notice = await getSiteNotice();
  if (!notice) return null;
  return (
    <div className="site-column mx-auto w-full max-w-md px-4 pt-3">
      <section
        aria-label="お知らせ"
        className="rounded-2xl border border-warn/40 bg-warn-soft px-4 py-3 text-sm"
      >
        <p className="font-bold text-warn">{notice.title}</p>
        <p className="mt-1 whitespace-pre-line text-ink">{notice.body}</p>
        <p className="mt-1 text-xs text-muted">{formatDateTime(notice.created_at)}</p>
      </section>
    </div>
  );
}
