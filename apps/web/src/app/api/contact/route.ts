import { CONTACT_CATEGORIES, contactRequestSchema, type OkResponse } from "@sakini/shared";
import { assertSameOrigin, getRequestAuth } from "@/lib/auth";
import { clientIp, jsonResponse, parseJsonBody, withErrorHandling } from "@/lib/http";
import { sendMail } from "@/lib/mailer";
import { enforceRateLimit } from "@/lib/rate-limit";
import { serverEnv } from "@/lib/server-env";

/** POST /api/contact：問い合わせ内容を運営宛てにメール送信する（ログイン不要） */
export const POST = withErrorHandling(async (request: Request) => {
  assertSameOrigin(request);
  await enforceRateLimit("contact", clientIp(request));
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

  return jsonResponse<OkResponse>({ ok: true });
});
