"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { ApiError } from "@sakini/api-client";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api-client";

type Action = "resolved" | "suspend" | "dismissed";

/** 通報の対応（対応済み／利用停止して対応済み／問題なし） */
export function ResolveButtons({
  reportId,
  reportedName,
}: {
  reportId: string;
  reportedName: string;
}) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState<Action | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function resolve(action: Action) {
    setPending(action);
    setError(null);
    try {
      await api.admin.resolveReport(reportId, {
        decision: action === "dismissed" ? "dismissed" : "resolved",
        suspendUser: action === "suspend",
      });
      router.refresh();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "保存できませんでした。");
      setPending(null);
    }
  }

  return (
    <div className="space-y-2">
      {confirming ? (
        <div className="space-y-2 rounded-2xl border border-danger/40 p-4">
          <p className="text-sm">
            {reportedName}
            さんを利用停止にします。成立中の本マッチングは終了し、回答前のAIマッチングは期限切れになります。本人にはメールで知らせます。
          </p>
          <Button
            type="button"
            variant="danger"
            loading={pending === "suspend"}
            disabled={pending !== null}
            onClick={() => resolve("suspend")}
          >
            利用停止にして対応済みにする
          </Button>
          <Button type="button" variant="ghost" onClick={() => setConfirming(false)}>
            戻る
          </Button>
        </div>
      ) : (
        <>
          <Button
            type="button"
            loading={pending === "resolved"}
            disabled={pending !== null}
            onClick={() => resolve("resolved")}
          >
            対応済みにする
          </Button>
          <Button
            type="button"
            variant="danger"
            disabled={pending !== null}
            onClick={() => setConfirming(true)}
          >
            利用停止にする
          </Button>
          <Button
            type="button"
            variant="secondary"
            loading={pending === "dismissed"}
            disabled={pending !== null}
            onClick={() => resolve("dismissed")}
          >
            問題なしとして閉じる
          </Button>
        </>
      )}
      {error ? <Alert tone="danger">{error}</Alert> : null}
    </div>
  );
}
