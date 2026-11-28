"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { ApiError } from "@sakini/api-client";
import { DISCOVER_TEXT } from "@sakini/shared";
import { Alert } from "@/components/ui/alert";
import { Card } from "@/components/ui/card";
import { api } from "@/lib/api-client";

/** 設定の切り替えの1行（研究・分析への協力の設定でも使う） */
export function Toggle({
  label,
  description,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  description: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <label
      className={`flex items-start justify-between gap-4 px-5 py-4 ${disabled ? "opacity-50" : ""}`}
    >
      <span>
        <span className="block font-bold">{label}</span>
        <span className="mt-1 block text-sm text-muted">{description}</span>
      </span>
      <input
        type="checkbox"
        role="switch"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-1 size-6 shrink-0 accent-[var(--color-brand)]"
      />
    </label>
  );
}

export function SettingsToggles({
  emailNotifications,
  paused,
  canPause,
  discoverable,
}: {
  emailNotifications: boolean;
  paused: boolean;
  canPause: boolean;
  /** さがすに出るか（設計判断 122） */
  discoverable: boolean;
}) {
  const router = useRouter();
  const [notify, setNotify] = useState(emailNotifications);
  const [isPaused, setIsPaused] = useState(paused);
  const [listed, setListed] = useState(discoverable);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function update(body: {
    emailNotifications?: boolean;
    agentPaused?: boolean;
    discoverable?: boolean;
  }) {
    // 押した直後に表示を切り替え、保存に失敗したら元に戻す
    const previous = { notify, isPaused, listed };
    if (body.emailNotifications !== undefined) setNotify(body.emailNotifications);
    if (body.agentPaused !== undefined) setIsPaused(body.agentPaused);
    if (body.discoverable !== undefined) setListed(body.discoverable);
    setBusy(true);
    setError(null);
    try {
      const result = await api.updateSettings(body);
      setNotify(result.emailNotifications);
      setIsPaused(result.status === "paused");
      setListed(result.discoverable);
      router.refresh();
    } catch (e) {
      setNotify(previous.notify);
      setIsPaused(previous.isPaused);
      setListed(previous.listed);
      setError(e instanceof ApiError ? e.message : "保存できませんでした。");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3">
      <Card className="divide-y divide-line p-0">
        <Toggle
          label="メール通知"
          description="AIマッチング、本マッチング、メッセージをメールでお知らせします。"
          checked={notify}
          disabled={busy}
          onChange={(value) => update({ emailNotifications: value })}
        />
        <Toggle
          label="お相手探しをお休みする"
          description="お休み中は、あなたのAIが新しいお相手と話しません。"
          checked={isPaused}
          disabled={busy || !canPause}
          onChange={(value) => update({ agentPaused: value })}
        />
        <Toggle
          label={DISCOVER_TEXT.settingLabel}
          description={DISCOVER_TEXT.settingDescription}
          checked={listed}
          disabled={busy || !canPause}
          onChange={(value) => update({ discoverable: value })}
        />
      </Card>
      {error ? <Alert tone="danger">{error}</Alert> : null}
    </div>
  );
}
