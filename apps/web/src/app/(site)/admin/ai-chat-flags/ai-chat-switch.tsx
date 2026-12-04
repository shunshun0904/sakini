"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { ApiError } from "@sakini/api-client";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api-client";

/** AIとの会話の全体のスイッチ（使えるようにする前に、もう一度確かめる。設計判断 190） */
export function AiChatSwitch({ enabled }: { enabled: boolean }) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(next: boolean) {
    setPending(true);
    setError(null);
    try {
      await api.admin.setAiChatEnabled({ enabled: next });
      setConfirming(false);
      router.refresh();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "切り替えられませんでした。");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="space-y-3">
      {error ? <Alert tone="danger">{error}</Alert> : null}
      {enabled ? (
        <Button variant="secondary" loading={pending} onClick={() => void save(false)}>
          AIとの会話を止める
        </Button>
      ) : confirming ? (
        <div className="space-y-3 rounded-2xl border border-brand bg-brand-soft p-4">
          <p className="text-sm">
            AIとの会話を書き足した規約とプライバシーポリシーを公開していることと、手順書の「AIとの会話」にある確認（費用の見込みと、弁護士の確認の前に使えるようにするときの考え方）が済んでいることを確かめてください。使えるようにすると、年齢確認の済んだ利用者が、提案のお相手のAIに質問できるようになり、返事ごとに
            Claude の費用がかかります。使えるようにしますか？
          </p>
          <div className="grid grid-cols-2 gap-2">
            <Button variant="secondary" onClick={() => setConfirming(false)} disabled={pending}>
              やめる
            </Button>
            <Button loading={pending} onClick={() => void save(true)}>
              使えるようにする
            </Button>
          </div>
        </div>
      ) : (
        <Button onClick={() => setConfirming(true)}>AIとの会話を使えるようにする</Button>
      )}
    </div>
  );
}
