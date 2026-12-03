import { selfiePoseOf } from "@sakini/shared";

/**
 * 年齢確認の機械の確認（設計判断 174）。β版の間は結果を運営の画面に出すだけで、承認・却下は目視で決める。
 * 結果と理由の言葉は、ワーカーの age_check/decision.py と合わせる。
 */

export type AgeCheckOutcome = "pass" | "review" | "error";

export const AGE_CHECK_OUTCOME_LABELS: Record<AgeCheckOutcome, string> = {
  pass: "3つとも確かめられた",
  review: "目視で確かめる点がある",
  error: "確認できなかった（やり直し待ち）",
};

const REASON_LABELS: Record<string, string> = {
  not_identity_document: "身分証に見えない",
  document_name_unreadable: "書類の名称が読めない",
  issuer_unreadable: "発行者が読めない",
  birth_date_unreadable: "生年月日が読めない",
  birth_date_mismatch: "書類の生年月日が、申告と違う",
  under_age: "書類の生年月日では18歳未満",
  no_selfie: "自撮りがない（顔認証を始める前の申請）",
  selfie_no_face: "自撮りに顔が見つからない",
  selfie_multiple_faces: "自撮りに顔が2つ以上ある",
  selfie_face_covered: "自撮りの顔が、サングラスや手などで隠れている",
  selfie_looks_young: "自撮りの推定年齢が18歳未満",
  selfie_photo_of_photo: "自撮りが、画面や紙の写真を撮ったものに見える",
  document_no_face: "書類に顔が見つからない",
  face_mismatch: "書類の顔と似ている度合いが、基準より低い",
  pose_mismatch: "指定と違うポーズ",
  pose_unclear: "ポーズが分からない",
  reader_refused: "読み取りの AI が答えなかった",
  image_unreadable: "画像を開けない",
  service_error: "確認の途中で失敗した",
  image_missing: "画像が見つからない",
};

export function ageCheckOutcomeLabel(outcome: string): string {
  return AGE_CHECK_OUTCOME_LABELS[outcome as AgeCheckOutcome] ?? outcome;
}

export function ageCheckReasonLabel(reason: string): string {
  return REASON_LABELS[reason] ?? reason;
}

/** 機械が見分けた手の形（指定できるポーズのほか、none と unclear がある） */
export function detectedPoseLabel(value: string | null): string {
  if (value === null) return "—";
  if (value === "none") return "手が写っていない、またはどれでもない";
  if (value === "unclear") return "はっきりしない";
  const pose = selfiePoseOf(value);
  return pose ? `${pose.mark} ${pose.label}` : value;
}

export type AgeCheckSummaryRow = { outcome: string; decision: string; item_count: number };

export type AgeCheckAgreement = {
  /** 機械の結果 × 運営の判断（pending・approved・rejected）の件数 */
  counts: Record<AgeCheckOutcome, Record<"pending" | "approved" | "rejected", number>>;
  /** 機械が「確かめられた」としたのに、運営が却下した数（自動の承認を入れる前に 0 に近いことを確かめる） */
  passButRejected: number;
  /** 運営が判断を済ませた、機械が「確かめられた」とした数 */
  passDecided: number;
  /** 運営が承認した数と、そのうち機械が「確かめられた」とした数（自動にすると目視が減る分） */
  approved: number;
  approvedAndPassed: number;
};

const OUTCOMES: AgeCheckOutcome[] = ["pass", "review", "error"];
const DECISIONS = ["pending", "approved", "rejected"] as const;

/** 機械の結果と運営の判断を突き合わせる（DB 関数 admin_age_check_summary の行から） */
export function ageCheckAgreement(rows: AgeCheckSummaryRow[]): AgeCheckAgreement {
  const counts = Object.fromEntries(
    OUTCOMES.map((o) => [o, Object.fromEntries(DECISIONS.map((d) => [d, 0]))]),
  ) as AgeCheckAgreement["counts"];
  for (const row of rows) {
    const outcome = row.outcome as AgeCheckOutcome;
    const decision = row.decision as (typeof DECISIONS)[number];
    if (OUTCOMES.includes(outcome) && DECISIONS.includes(decision)) {
      counts[outcome][decision] += row.item_count;
    }
  }
  const approved = OUTCOMES.reduce((sum, o) => sum + counts[o].approved, 0);
  return {
    counts,
    passButRejected: counts.pass.rejected,
    passDecided: counts.pass.approved + counts.pass.rejected,
    approved,
    approvedAndPassed: counts.pass.approved,
  };
}
