import { NextResponse } from "next/server";

/**
 * 同じサイトの中のパスへ移すレスポンス。Location は相対のパスのまま返す（設計判断 159）。
 *
 * route handler の request.nextUrl・request.url は、ブラウザが開いた URL ではなく、サーバーの起動の設定
 * （コンテナでは HOSTNAME=0.0.0.0・PORT=3000 なので https://0.0.0.0:3000）から作られる。それを基にした絶対 URL に
 * 移すと、ロードバランサーの外にいるブラウザは開けない（メールのログインのリンクを押しても先へ進めなかった）。
 * 相対の Location は、ブラウザが今開いている URL（https://<ドメイン>/…）を基に解かれる。
 * proxy.ts の転送も、Next.js が同じように相対にしている
 */
export function redirectToPath(path: string, status: 303 | 307 = 307): NextResponse {
  if (!path.startsWith("/") || path.startsWith("//") || path.startsWith("/\\")) {
    // 呼ぶ側の誤り。外のサイトへは移さない
    throw new Error(`redirectToPath にはサイトの中のパスだけを渡す: ${path}`);
  }
  return new NextResponse(null, { status, headers: { Location: path } });
}
