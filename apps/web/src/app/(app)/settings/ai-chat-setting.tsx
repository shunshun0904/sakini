"use client";

import { useState } from "react";
import { ApiError } from "@sakini/api-client";
import { AI_CHAT_TEXT } from "@sakini/shared";
import { Alert } from "@/components/ui/alert";
import { Card } from "@/components/ui/card";
import { api } from "@/lib/api-client";
import { Toggle } from "./settings-toggles";

/**
 * AIとの会話（設計判断 190）：AIマッチングしたお相手が、あなたのAIと話せるか（既定はオン）。
 * オフにすると新しく話せなくなる（これまでの会話は、提案の画面で読める）。運営が止めている間は出さない
 */
export function AiChatSetting({ initial }: { initial: boolean }) {
  const [open, setOpen] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function update(value: boolean) {
    // 押した直後に表示を切り替え、保存に失敗したら元に戻す
    const previous = open;
    setOpen(value);
    setBusy(true);
    setError(null);
    try {
      const result = await api.updateSettings({ aiChatOpen: value });
      setOpen(result.aiChatOpen);
    } catch (e) {
      setOpen(previous);
      setError(e instanceof ApiError ? e.message : "保存できませんでした。");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3">
      <Card className="p-0">
        <Toggle
          label={AI_CHAT_TEXT.settingLabel}
          description={AI_CHAT_TEXT.settingDescription}
          checked={open}
          disabled={busy}
          onChange={(value) => void update(value)}
        />
      </Card>
      {error ? <Alert tone="danger">{error}</Alert> : null}
    </div>
  );
}
