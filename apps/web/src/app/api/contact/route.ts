import {
  CONTACT_CATEGORIES,
  contactRequestSchema,
  redactError,
  type OkResponse,
} from "@sakini/shared";
import { assertSameOrigin, getRequestAuth } from "@/lib/auth";
import { clientIp, jsonResponse, parseJsonBody, withErrorHandling } from "@/lib/http";
import { sendMail } from "@/lib/mailer";
import { enforceIpRateLimit } from "@/lib/rate-limit";
import { serverEnv } from "@/lib/server-env";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

/**
 * POST /api/contact：問い合わせ内容を運営宛てにメール送信する（ログイン不要）。
 * 「ご意見・ご要望」は、運営の画面の「利用者の声」でも読めるよう、本文を残す（設計判断 94）
 */
export const POST = withErrorHandling(async (request: Request) => {
  assertSameOrigin(request);
  await enforceIpRateLimit("contact", clientIp(request));
  const body = await parseJsonBody(request, contactRequestSchema);
  const auth = await getRequestAuth(request);

  const category =
    CONTACT_CATEGORIES.find((c) => c.value === body.category)?.label ?? body.category;
  await sendMail({
    to: serverEnv.mailOperatorTo,
    replyTo: body.email,
    subject: `【Sakini 問い合わせ】${category}`,
    text: [
      `種類: ${category}`,
      `お名前: ${body.name || "（未入力）"}`,
      `メール: ${body.email}`,
      `ログイン中の利用者ID: ${auth?.user.id ?? "（未ログイン）"}`,
      "",
      body.message,
    ].join("\n"),
  });

  if (body.category === "feedback") {
    // ログインしていない人の問い合わせも受けるため service role で書く。内容は zod で確かめ、回数制限をかけたうえで、
    // 決まった形の行（問い合わせのご意見と本文。ログイン中なら本人）だけを書く。メールは送れているので、残せなくても成功にする
    const { error } = await createSupabaseAdminClient()
      .from("feedback")
      .insert({ source: "contact", user_id: auth?.user.id ?? null, body: body.message });
    if (error) console.error("[contact] failed to save feedback", redactError(error));
  }

  return jsonResponse<OkResponse>({ ok: true });
});
