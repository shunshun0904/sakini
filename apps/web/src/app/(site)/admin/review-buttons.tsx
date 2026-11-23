"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { ApiError } from "@sakini/api-client";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { TextInput } from "@/components/ui/field";
import { api } from "@/lib/api-client";

const REJECT_REASONS = [
  "画像が不鮮明で読み取れない",
  "生年月日が書類と一致しない",
  "書類の種類が対象外",
  "書類の有効期限が切れている",
];

/** 承認・却下のボタン（年齢確認と写真で共通） */
export function ReviewButtons({ kind, id }: { kind: "age" | "photo"; id: string }) {
  const router = useRouter();
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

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
          <Button
            type="button"
            variant="danger"
            loading={pending}
            disabled={!reason.trim()}
            onClick={() => review("rejected")}
          >
            却下する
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
