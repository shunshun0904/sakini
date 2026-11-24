"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { ApiError } from "@sakini/api-client";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api-client";

type Decision = "resolved" | "dismissed";

/** AI の内容の報告の対応（対応済み／問題なし） */
export function AiReportButtons({ reportId }: { reportId: string }) {
  const router = useRouter();
  const [pending, setPending] = useState<Decision | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function resolve(decision: Decision) {
    setPending(decision);
    setError(null);
    try {
      await api.admin.resolveAiReport(reportId, { decision });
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
        loading={pending === "resolved"}
        disabled={pending !== null}
        onClick={() => resolve("resolved")}
      >
        対応済みにする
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
      {error ? <Alert tone="danger">{error}</Alert> : null}
    </div>
  );
}
