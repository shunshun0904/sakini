"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { ApiError } from "@sakini/api-client";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api-client";

type Action = "resolved" | "suspend" | "dismissed";

/**
 * 会話の不適切な内容（kind=conversation。設計判断 101）と、AIとの会話の確かめる質問（kind=ai_chat。設計判断 190）の
 * 対応（対応済み／見つかった本人を利用停止して対応済み／問題なし）
 */
export function FlagButtons({
  flagId,
  flaggedName,
  canSuspend,
  kind = "conversation",
}: {
  flagId: string;
  flaggedName: string;
  /** 利用停止にできる（退会・利用停止の済んだ人には出さない） */
  canSuspend: boolean;
  kind?: "conversation" | "ai_chat";
}) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState<Action | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function resolve(action: Action) {
    setPending(action);
    setError(null);
    try {
      const body = {
        decision: action === "dismissed" ? ("dismissed" as const) : ("resolved" as const),
        suspendUser: action === "suspend",
      };
      await (kind === "ai_chat"
        ? api.admin.resolveAiChatFlag(flagId, body)
        : api.admin.resolveConversationFlag(flagId, body));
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
            {flaggedName}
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
          {canSuspend ? (
            <Button
              type="button"
              variant="danger"
              disabled={pending !== null}
              onClick={() => setConfirming(true)}
            >
              この人を利用停止にする
            </Button>
          ) : null}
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
