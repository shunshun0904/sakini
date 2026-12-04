/**
 * 年齢確認の自撮りの顔の数値での照らし合わせ（設計判断 189）。ワーカーが Amazon Rekognition のコレクションで
 * 似ている顔を探して DB に残し、DB 関数 age_verification_face_checks が申請ごとの結果を返す。ここでは、
 * 審査の画面に出す形（申請ごとの状態と、似ている人の一覧）にまとめる。同じ人かを決めるのは運営
 */

/** 似ている人の区分（氏名と生年月日の照らし合わせ〔設計判断 188〕と同じ言葉で出す） */
export type FaceMatchKind = "unavailable" | "registered" | "pending";

export type FaceMatch = {
  userId: string;
  kind: FaceMatchKind;
  /** 似ている度合い（Rekognition の Similarity。0〜100） */
  similarity: number;
};

/** 申請ごとの照らし合わせの結果 */
export type FaceCheck =
  /** 照らし合わせの途中（失敗したときは、次の回にやり直す） */
  | { state: "waiting" }
  /** 自撮りから顔の数値を作れなかった（画像がない・開けない・顔が見つからない） */
  | { state: "no_face" }
  /** 顔を登録した。似ている人がいなければ空 */
  | { state: "done"; matches: FaceMatch[] };

/** age_verification_face_checks の1行。照らし合わせの結果ごとに1行（似ている人がいなければ、相手の欄が空の1行） */
export type FaceCheckRow = {
  verification_id: string;
  indexed_at: string | null;
  face_found: boolean;
  matched_user_id: string | null;
  matched_status: string | null;
  similarity: number | null;
};

const KIND_ORDER: Record<FaceMatchKind, number> = { unavailable: 0, registered: 1, pending: 2 };

function isFaceMatchKind(value: string | null): value is FaceMatchKind {
  return value !== null && Object.hasOwn(KIND_ORDER, value);
}

/**
 * 申請の ID ごとに、照らし合わせの状態と似ている人をまとめる。DB の行がない申請（まだ照らし合わせていない、
 * または照らし合わせを止めている）は入れない。似ている人は、利用停止の人・登録済みの人・審査待ちの順に、
 * 同じ区分の中では似ている度合いの高い順に並べる
 */
export function collectFaceChecks(rows: FaceCheckRow[]): Map<string, FaceCheck> {
  const checks = new Map<string, FaceCheck>();
  for (const row of rows) {
    if (!row.indexed_at) {
      checks.set(row.verification_id, { state: "waiting" });
      continue;
    }
    if (!row.face_found) {
      checks.set(row.verification_id, { state: "no_face" });
      continue;
    }
    const current = checks.get(row.verification_id);
    const matches = current?.state === "done" ? current.matches : [];
    if (
      row.matched_user_id &&
      isFaceMatchKind(row.matched_status) &&
      !matches.some((m) => m.userId === row.matched_user_id)
    ) {
      matches.push({
        userId: row.matched_user_id,
        kind: row.matched_status,
        similarity: Number(row.similarity ?? 0),
      });
    }
    checks.set(row.verification_id, { state: "done", matches });
  }
  for (const check of checks.values()) {
    if (check.state !== "done") continue;
    check.matches.sort(
      (a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || b.similarity - a.similarity,
    );
  }
  return checks;
}

/** 似ている人の利用者の ID（重なりなし）。相手のプロフィールと写真を読むのに使う */
export function faceMatchedUserIds(checks: Map<string, FaceCheck>): string[] {
  return [
    ...new Set(
      [...checks.values()].flatMap((check) =>
        check.state === "done" ? check.matches.map((m) => m.userId) : [],
      ),
    ),
  ];
}
