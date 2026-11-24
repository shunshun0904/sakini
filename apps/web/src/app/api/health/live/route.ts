/**
 * GET /api/health/live：サーバーが動いているかだけを返す（AWS のロードバランサーの見張り用）。
 * DB は見ない。Supabase が一時的に止まっても、ECS が画面のサーバーを入れ替え続けないようにするため。
 * DB まで届くかは /api/health で見る。
 */
export const dynamic = "force-dynamic";

export function GET() {
  return Response.json({ status: "ok" });
}
