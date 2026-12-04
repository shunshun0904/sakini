import {
  AGE_REJECT_REASON_MINOR,
  PATHS,
  adminReviewRequestSchema,
  ageRetryBlockedText,
  isBlockingAgeRejection,
  type AdminReviewRequest,
  type OkResponse,
} from "@sakini/shared";
import type { NextRequest } from "next/server";
import { z } from "zod";
import { cancelSubscription, removeAccountData } from "@/lib/account-removal";
import { requireOperator } from "@/lib/auth";
import { HttpError, jsonResponse, parseJsonBody, withErrorHandling } from "@/lib/http";
import { sendMailSafely } from "@/lib/mailer";
import { publicEnv } from "@/lib/env";
import { removeIdDocumentImages } from "@/lib/id-documents";
import { identityKeySecret, identityNameKeys } from "@/lib/identity-keys";
import { applyFreeMonthsAsCredit, referralParties } from "@/lib/referral-rewards";
import { getServicePhase } from "@/lib/service-phase";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { recordOperatorAction } from "@/lib/audit";

const idSchema = z.uuid();

/** 18歳未満と分かって却下するか（登録の内容を消し、ログインできなくする。設計判断 135） */
function isMinorRejection(body: AdminReviewRequest): boolean {
  return body.decision === "rejected" && body.rejectReason?.trim() === AGE_REJECT_REASON_MINOR;
}

/**
 * 同じ人の登録（すでに登録している・利用停止の人と同じ）として却下するか。
 * 却下の回数の上限を待たずに、画面から出し直せなくする（設計判断 188）
 */
function isBlockingRejection(body: AdminReviewRequest): boolean {
  return body.decision === "rejected" && isBlockingAgeRejection(body.rejectReason);
}

/**
 * 承認するときに残す、氏名と生年月日の符号（同じ人の二重登録を見つける。設計判断 188）。
 * 氏名のない申請（氏名の欄を足す前の申請）や、鍵がない本番では残さない
 */
function approvalNameKeys(
  target: { family_name: string | null; given_name: string | null },
  birthDate: string | null | undefined,
): { keys: string[]; birthDate: string } | null {
  if (!target.family_name || !birthDate) return null;
  const secret = identityKeySecret();
  if (!secret) {
    console.error("[identity] ACCOUNT_SIGNAL_SECRET is not set: name keys are not kept");
    return null;
  }
  const keys = identityNameKeys(
    { familyName: target.family_name, givenName: target.given_name, birthDate },
    secret,
  );
  return keys.length > 0 ? { keys, birthDate } : null;
}

/**
 * 審査の結果のメール。却下で出し直しの上限に達したら、出し直しの代わりにお問い合わせへ案内する（設計判断 80）。
 * 同じ人の登録として却下したときは、その旨とお問い合わせを案内する（設計判断 188）
 */
async function reviewMail(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  userId: string,
  body: AdminReviewRequest,
  reverification: boolean,
): Promise<{ subject: string; text: string }> {
  if (isMinorRejection(body)) {
    return {
      subject: "【Sakini】ご利用いただけません",
      text: [
        "提出いただいた書類で、18歳未満であることを確認しました。",
        "Sakini は、法律により18歳未満の方はご利用いただけません。",
        "ご登録の内容（質問票・あなたのAI・写真など）は消し、ログインもできなくしました。",
      ].join("\n"),
    };
  }
  if (body.decision === "approved" && reverification) {
    // 本人確認のやり直し（設計判断 83）が済んだ
    return {
      subject: "【Sakini】本人確認が完了しました",
      text: [
        "本人確認のやり直しが完了しました。ご協力ありがとうございました。",
        "これまでどおり、AIマッチングとメッセージをお使いいただけます。",
        "",
        `${publicEnv.siteUrl}${PATHS.home}`,
      ].join("\n"),
    };
  }
  if (body.decision === "approved") {
    // 事前登録の間は、AIマッチングはβ版の公開から始まる
    const prelaunch = (await getServicePhase()) === "prelaunch";
    return {
      subject: "【Sakini】年齢確認が完了しました",
      text: [
        "年齢確認が完了しました。",
        prelaunch
          ? "登録の手続きが済んでいれば、β版の公開の日からAIマッチングが始まります。β版を公開したら、メールでお知らせします。"
          : "登録の手続きが済んでいれば、今夜からAIマッチングが始まります。",
        "",
        `${publicEnv.siteUrl}/home`,
      ].join("\n"),
    };
  }
  if (isBlockingRejection(body)) {
    const blocked = ageRetryBlockedText(body.rejectReason);
    return {
      subject: `【Sakini】${blocked.title}`,
      text: [blocked.body, "", `${publicEnv.siteUrl}${PATHS.contact}`].join("\n"),
    };
  }
  const { data: retry, error } = await admin.rpc("age_verification_retries", {
    p_user_ids: [userId],
  });
  if (error) throw error;
  const reason = [
    "提出いただいた書類と自撮りでは、年齢とご本人の確認ができませんでした。",
    `理由：${body.rejectReason ?? ""}`,
    "",
  ];
  if (retry?.[0]?.blocked) {
    return {
      subject: "【Sakini】年齢確認について、お問い合わせをお願いします",
      text: [
        ...reason,
        "出し直しの回数が上限に達したため、画面からは提出し直せません。",
        "お手数ですが、次のお問い合わせフォーム（種類：登録・ログイン・退会）からご連絡ください。運営が確かめて、ご案内します。",
        `${publicEnv.siteUrl}${PATHS.contact}`,
      ].join("\n"),
    };
  }
  return {
    subject: "【Sakini】年齢確認をやり直してください",
    text: [
      ...reason,
      "お手数ですが、次のページから書類と自撮りを提出し直してください（自撮りのポーズは新しく指定します）。",
      `${publicEnv.siteUrl}${PATHS.age}`,
    ].join("\n"),
  };
}

/**
 * POST /api/admin/age-verifications/{id}/review：承認または却下。
 * 承認時に profiles.age_verified_at を更新し、どちらの場合も身分証の画像を削除する（審査記録は残す）。
 */
export const POST = withErrorHandling(
  async (request: NextRequest, ctx: RouteContext<"/api/admin/age-verifications/[id]/review">) => {
    const { user: operator } = await requireOperator(request);
    const { id } = await ctx.params;
    if (!idSchema.safeParse(id).success) throw new HttpError("not_found");
    const body = await parseJsonBody(request, adminReviewRequestSchema);

    const admin = createSupabaseAdminClient();
    // 本人確認のやり直しか（承認すると依頼が消えるので、審査の前に読む）
    const { data: target, error: targetError } = await admin
      .from("age_verifications")
      .select("user_id, family_name, given_name")
      .eq("id", id)
      .maybeSingle();
    if (targetError) throw targetError;
    if (!target) throw new HttpError("not_found");
    const { data: before, error: beforeError } = await admin
      .from("profiles")
      .select("reverification_requested_at, birth_date")
      .eq("user_id", target.user_id)
      .maybeSingle();
    if (beforeError) throw beforeError;
    const reverification = Boolean(before?.reverification_requested_at);
    const blocking = isBlockingRejection(body);
    // 承認するときは、氏名と生年月日の符号を残す（氏名そのものは、審査が済むと DB が消す。設計判断 188）
    const nameKeys =
      body.decision === "approved" ? approvalNameKeys(target, before?.birth_date) : null;
    // 18歳未満なら、審査を記録する前に定期購読を止めておく（止められなければ何も変えずに失敗させる）
    const minor = isMinorRejection(body);
    if (minor) await cancelSubscription(admin, target.user_id);

    const { data, error } = await admin.rpc("review_age_verification", {
      p_verification_id: id,
      p_reviewer_id: operator.id,
      p_decision: body.decision,
      ...(body.rejectReason ? { p_reject_reason: body.rejectReason } : {}),
      ...(blocking ? { p_block_retry: true } : {}),
      ...(nameKeys ? { p_name_keys: nameKeys.keys, p_name_birth_date: nameKeys.birthDate } : {}),
    });
    if (error) {
      if (error.code === "P0002") throw new HttpError("not_found");
      if (error.code === "55000") throw new HttpError("conflict", "この申請はすでに審査済みです。");
      if (error.message.includes("birth date changed")) {
        throw new HttpError(
          "conflict",
          "審査の途中で、申告の生年月日が変わりました。画面を開き直してから、もう一度審査してください。",
        );
      }
      if (error.message.includes("under 18")) {
        throw new HttpError(
          "precondition_failed",
          "申告された生年月日では18歳未満のため承認できません。",
        );
      }
      if (error.code === "22023") throw new HttpError("validation_error", error.message);
      throw error;
    }

    const reviewed = data?.[0];
    if (!reviewed) throw new HttpError("not_found");

    // 審査が済んだら、書類と顔認証の自撮りの画像を削除する（途中で失敗した申請の画像も一緒に消す）
    const reviewedAt = new Date();
    if (await removeIdDocumentImages(admin, reviewed.user_id, reviewedAt)) {
      await admin
        .from("age_verifications")
        .update({
          storage_path: null,
          selfie_path: null,
          image_deleted_at: reviewedAt.toISOString(),
        })
        .eq("id", id);
    }

    const { data: emails } = await admin.rpc("get_user_emails", { p_user_ids: [reviewed.user_id] });
    const to = emails?.[0]?.email;
    if (to) {
      await sendMailSafely({
        to,
        ...(await reviewMail(admin, reviewed.user_id, body, reverification)),
      });
    }

    // 友だち紹介が成立したら（特典は DB のトリガーで作られる）、有料会員中の人には値引きを入れる
    if (body.decision === "approved") {
      await applyFreeMonthsAsCredit(admin, await referralParties(admin, reviewed.user_id));
    }

    await recordOperatorAction(admin, operator.id, {
      action: "review_age_verification",
      targetType: "age_verification",
      targetId: id,
      targetUserId: reviewed.user_id,
      detail: {
        decision: body.decision,
        reverification,
        ...(minor ? { minor: true } : {}),
        ...(blocking ? { blocked: true } : {}),
        ...(nameKeys ? { nameKeys: nameKeys.keys.length } : {}),
      },
    });

    // 18歳未満と分かったら、退会と同じように登録の内容を消し、ログインできなくする（審査の記録は残る）
    if (minor) await removeAccountData(admin, reviewed.user_id);
    return jsonResponse<OkResponse>({ ok: true });
  },
);
