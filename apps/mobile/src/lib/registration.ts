import { ApiError } from "@sakini/api-client";
import {
  DEFAULT_SERVICE_AREA,
  STORAGE_BUCKETS,
  isSelfiePose,
  needsAgeVerificationSubmission,
  resolveNextPath,
  type AppPath,
  type DocumentType,
  type ReviewStatus,
  type SelfiePose,
  isReverificationRequested,
} from "@sakini/shared";
import type { AppApi } from "./api";
import { IMAGE_MAX_SIDE, prepareJpeg, uploadJpeg, type PickedImage } from "./images";
import type { LoadedState } from "./onboarding";
import type { AppSupabase } from "./supabase";

/** 提供エリアの都道府県コード（Web の getServiceArea と同じ。読めないときは全国） */
export async function loadServiceArea(supabase: AppSupabase): Promise<string[]> {
  const { data, error } = await supabase.rpc("get_service_area_prefectures");
  if (error || !data) return [...DEFAULT_SERVICE_AREA];
  return data;
}

export type LatestAgeVerification = {
  status: ReviewStatus;
  documentType: DocumentType;
  rejectReason: string | null;
  createdAt: string;
};

/** 年齢確認の画面（Web の /onboarding/age と同じ中身） */
export type AgeData =
  | {
      kind: "form";
      /** 自撮りで指定するポーズ（サーバーが選ぶ。申請するまでは同じポーズ） */
      pose: SelfiePose;
      /** 前に入れた生年月日（出し直しのとき） */
      birthDate: string | null;
      /** 前の申請が却下されたときの理由 */
      rejectReason: string | null;
      /** 運営から本人確認のやり直しを頼まれている（設計判断 83） */
      reverification: boolean;
      /** あなたのAIができてから来た（最後の手続きだと伝える。設計判断 135） */
      agentReady: boolean;
    }
  | {
      kind: "status";
      approved: boolean;
      /** 本人確認のやり直しを審査中 */
      reverification: boolean;
      latest: LatestAgeVerification | null;
      next: AppPath;
    }
  | {
      /**
       * 却下が上限に達した・同じ人の登録として却下した（出し直しのフォームの代わりに、お問い合わせへ案内する。
       * 設計判断 80・188）
       */
      kind: "blocked";
      rejectReason: string | null;
    };

export async function loadAgeData(
  supabase: AppSupabase,
  userId: string,
  state: LoadedState,
): Promise<AgeData> {
  const { data: latest, error } = await supabase
    .from("age_verifications")
    .select("status, document_type, reject_reason, created_at")
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;

  if (needsAgeVerificationSubmission(state)) {
    const { data: retry, error: retryError } = await supabase.rpc("age_verification_retry");
    if (retryError) throw retryError;
    if (retry?.[0]?.blocked) {
      return {
        kind: "blocked",
        rejectReason: latest?.status === "rejected" ? (latest.reject_reason ?? "") : null,
      };
    }
    const { data: pose, error: poseError } = await supabase.rpc("issue_selfie_pose");
    if (poseError) throw poseError;
    if (!isSelfiePose(pose)) throw new Error(`unknown selfie pose: ${String(pose)}`);
    const reverification = isReverificationRequested(state.profile);
    return {
      kind: "form",
      pose,
      birthDate: state.profileRow.birth_date,
      rejectReason: latest?.status === "rejected" ? (latest.reject_reason ?? "") : null,
      reverification,
      agentReady: state.hasActivePersona && !reverification && latest?.status !== "rejected",
    };
  }
  const reverification = isReverificationRequested(state.profile);
  return {
    kind: "status",
    approved: state.profile.age_verified_at !== null && !reverification,
    reverification,
    latest: latest
      ? {
          status: latest.status,
          documentType: latest.document_type,
          rejectReason: latest.reject_reason,
          createdAt: latest.created_at,
        }
      : null,
    next: resolveNextPath(state),
  };
}

export type AgeSubmission = {
  documentType: DocumentType;
  birthDate: string;
  /** 書類のとおりの姓・名（名がない方は空。設計判断 188） */
  familyName: string;
  givenName: string;
  document: PickedImage;
  selfie: PickedImage;
};

/** next は API が返す「次の画面」のパス */
export type SubmitResult = { ok: true; next: string } | { ok: false; message: string };

/**
 * 年齢確認を申請する（Web の age-verification-form.tsx と同じ流れ）。
 * 書類と自撮りを JPEG に整えて本人のフォルダへ送り、そのパスを API に渡す。
 */
export async function submitAgeVerification({
  supabase,
  api,
  userId,
  submission,
}: {
  supabase: AppSupabase;
  api: Pick<AppApi, "submitAgeVerification">;
  userId: string;
  submission: AgeSubmission;
}): Promise<SubmitResult> {
  let images: [ArrayBuffer, ArrayBuffer];
  try {
    images = await Promise.all([
      prepareJpeg(submission.document.uri, IMAGE_MAX_SIDE.document),
      prepareJpeg(submission.selfie.uri, IMAGE_MAX_SIDE.selfie),
    ]);
  } catch {
    return {
      ok: false,
      message: "画像を読み込めませんでした。撮り直すか、別の画像を選んでください。",
    };
  }

  const [storagePath, selfiePath] = await Promise.all(
    images.map((data) => uploadJpeg(supabase, STORAGE_BUCKETS.idDocuments, userId, data)),
  );
  if (!storagePath || !selfiePath) {
    return {
      ok: false,
      message: "画像をアップロードできませんでした。通信環境を確かめて、もう一度お試しください。",
    };
  }

  try {
    const result = await api.submitAgeVerification({
      documentType: submission.documentType,
      storagePath,
      selfiePath,
      birthDate: submission.birthDate,
      familyName: submission.familyName,
      givenName: submission.givenName,
    });
    return { ok: true, next: result.next };
  } catch (e) {
    return { ok: false, message: e instanceof ApiError ? e.message : "申請できませんでした。" };
  }
}
