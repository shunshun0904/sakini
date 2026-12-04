"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { ApiError } from "@sakini/api-client";
import {
  AGE_REJECT_REASON_DUPLICATE,
  AGE_REJECT_REASON_MINOR,
  AGE_REJECT_REASON_NAME_MISMATCH,
  AGE_REJECT_REASON_UNAVAILABLE,
  isBlockingAgeRejection,
} from "@sakini/shared";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { TextInput } from "@/components/ui/field";
import { api } from "@/lib/api-client";

const REJECT_REASONS = [
  "画像が不鮮明で読み取れない",
  "生年月日が書類と一致しない",
  "書類の種類が対象外",
  "書類の有効期限が切れている",
  // 確かめる3点の②（顔）と③（ポーズ）。利用者にもメールと画面でそのまま伝わる（設計判断 177）
  "自撮りの顔が書類の写真と照合できない",
  "自撮りが指定のポーズになっていない",
  // 確かめる4点の④（申告のお名前が書類の氏名と同じ）。出し直せる（設計判断 188）
  AGE_REJECT_REASON_NAME_MISMATCH,
  // 選ぶと、登録の内容を消してログインできなくする（設計判断 135）
  AGE_REJECT_REASON_MINOR,
  // 同じ人の登録と確かめたとき。選ぶと、画面から出し直せなくする（設計判断 188）
  AGE_REJECT_REASON_DUPLICATE,
  AGE_REJECT_REASON_UNAVAILABLE,
];

/** 承認・却下のボタン（年齢確認と写真で共通） */
export function ReviewButtons({ kind, id }: { kind: "age" | "photo"; id: string }) {
  const router = useRouter();
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const minor = kind === "age" && reason.trim() === AGE_REJECT_REASON_MINOR;
  const blocking = kind === "age" && isBlockingAgeRejection(reason);

  async function review(decision: "approved" | "rejected") {
    setPending(true);
    setError(null);
    try {
      const body = decision === "rejected" ? { decision, rejectReason: reason } : { decision };
      if (kind === "age") await api.admin.reviewAgeVerification(id, body);
      else await api.admin.reviewPhoto(id, body);
      router.refresh();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "保存できませんでした。");
      setPending(false);
    }
  }

  return (
    <div className="space-y-3">
      {rejecting ? (
        <div className="space-y-2">
          <label className="block text-sm font-bold" htmlFor={`reason-${id}`}>
            却下の理由（利用者にメールで伝えます）
          </label>
          <div className="flex flex-wrap gap-2">
            {(kind === "age" ? REJECT_REASONS : ["プロフィール写真として不適切"]).map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => setReason(r)}
                className="rounded-full border border-line px-3 py-1 text-xs"
              >
                {r}
              </button>
            ))}
          </div>
          <TextInput
            id={`reason-${id}`}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          {minor ? (
            <Alert tone="danger" title="この理由で却下すると、登録の内容を消します">
              質問票・あなたのAI・写真などを消し、この人はログインできなくなります。元に戻せません（審査の記録は残ります）。
            </Alert>
          ) : null}
          {blocking ? (
            <Alert tone="warn" title="この理由で却下すると、画面から出し直せなくなります">
              却下の回数の上限を待たずに、本人の画面とメールでお問い合わせへ案内します。同じ人と確かめたときだけ選んでください（間違えたときは「出し直しの上限に届いた人」から戻せます）。
            </Alert>
          ) : null}
          <Button
            type="button"
            variant="danger"
            loading={pending}
            disabled={!reason.trim()}
            onClick={() => review("rejected")}
          >
            {minor ? "却下して登録を消す" : blocking ? "却下して出し直せなくする" : "却下する"}
          </Button>
          <Button type="button" variant="ghost" onClick={() => setRejecting(false)}>
            戻る
          </Button>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-2">
          <Button type="button" loading={pending} onClick={() => review("approved")}>
            承認
          </Button>
          <Button type="button" variant="secondary" onClick={() => setRejecting(true)}>
            却下
          </Button>
        </div>
      )}
      {error ? <Alert tone="danger">{error}</Alert> : null}
    </div>
  );
}
