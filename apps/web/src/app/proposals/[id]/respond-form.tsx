"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { LIKENESS_RATING_LABELS } from "@sakini/shared";
import { ApiError } from "@sakini/api-client";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ChoiceFieldset, ChoiceOption } from "@/components/ui/field";
import { api } from "@/lib/api-client";

const RATINGS = [5, 4, 3, 2, 1] as const;

/** 提案への回答（本人らしさの評価と、会ってみたい／見送る） */
export function RespondForm({
  proposalId,
  counterpartName,
}: {
  proposalId: string;
  counterpartName: string;
}) {
  const router = useRouter();
  const [rating, setRating] = useState<number | null>(null);
  const [pending, setPending] = useState<"accepted" | "declined" | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function respond(decision: "accepted" | "declined") {
    if (rating === null) {
      setError("先に、エージェントの本人らしさを選んでください。");
      return;
    }
    setPending(decision);
    setError(null);
    try {
      const result = await api.respondToProposal(proposalId, { decision, likenessRating: rating });
      if (result.status === "expired") setError("回答の期限を過ぎていました。");
      router.refresh();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "回答を送れませんでした。");
    } finally {
      setPending(null);
    }
  }

  return (
    <Card className="space-y-5">
      <ChoiceFieldset
        legend="この会話のあなたのエージェントは、どのくらいあなたらしかったですか？"
        help="エージェントを改善するために使います。相手には伝わりません。"
        required
      >
        <div className="grid gap-2">
          {RATINGS.map((value) => (
            <ChoiceOption
              key={value}
              type="radio"
              name="likeness"
              value={String(value)}
              label={`${value}：${LIKENESS_RATING_LABELS[value]}`}
              checked={rating === value}
              onChange={() => {
                setRating(value);
                setError(null);
              }}
            />
          ))}
        </div>
      </ChoiceFieldset>

      <div className="space-y-3">
        <p className="font-bold">{counterpartName}さんと会ってみたいですか？</p>
        <Button
          type="button"
          loading={pending === "accepted"}
          disabled={pending !== null}
          onClick={() => respond("accepted")}
        >
          会ってみたい
        </Button>
        <Button
          type="button"
          variant="secondary"
          loading={pending === "declined"}
          disabled={pending !== null}
          onClick={() => respond("declined")}
        >
          見送る
        </Button>
        <p className="text-xs text-muted">
          あなたの回答は相手に伝わりません。お互いが「会ってみたい」と答えたときだけ、メッセージを送り合えるようになります。
        </p>
      </div>
      {error ? <Alert tone="danger">{error}</Alert> : null}
    </Card>
  );
}
