"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { ApiError } from "@sakini/api-client";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api-client";

type Decision = "ok" | "hidden";

/** 注意が出たメッセージの確認（問題なし／非表示にする） */
export function CautionButtons({ messageId }: { messageId: string }) {
  const router = useRouter();
  const [pending, setPending] = useState<Decision | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function review(decision: Decision) {
    setPending(decision);
    setError(null);
    try {
      await api.admin.reviewMessageCaution(messageId, { decision });
      router.refresh();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "保存できませんでした。");
      setPending(null);
    }
  }

  return (
    <div className="space-y-2">
      <Button
        type="button"
        variant="danger"
        loading={pending === "hidden"}
        disabled={pending !== null}
        onClick={() => review("hidden")}
      >
        非表示にする
      </Button>
      <Button
        type="button"
        variant="secondary"
        loading={pending === "ok"}
        disabled={pending !== null}
        onClick={() => review("ok")}
      >
        問題なし
      </Button>
      {error ? <Alert tone="danger">{error}</Alert> : null}
    </div>
  );
}
