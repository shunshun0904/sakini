"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { ApiError } from "@sakini/api-client";
import { AI_CHAT_TEXT, AUTO_MATCHING_TEXT, DISCOVER_TEXT } from "@sakini/shared";
import { HelpLink } from "@/components/help-link";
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
  /** 要るときだけ1行（詳しい説明はヘルプに置く。設計判断 256） */
  description?: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <label
      className={`flex items-center justify-between gap-4 px-5 py-4 ${disabled ? "opacity-50" : ""}`}
    >
      <span>
        <span className="block font-bold">{label}</span>
        {description ? <span className="block text-sm text-muted">{description}</span> : null}
      </span>
      <input
        type="checkbox"
        role="switch"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        className="size-6 shrink-0 accent-[var(--color-brand)]"
      />
    </label>
  );
}

export function SettingsToggles({
  emailNotifications,
  paused,
  canPause,
  discoverable,
  autoMatching,
  aiChatOpen,
}: {
  emailNotifications: boolean;
  paused: boolean;
  canPause: boolean;
  /** さがすに出るか（設計判断 122） */
  discoverable: boolean;
  /** 毎晩の自動のAIマッチング（設計判断 197） */
  autoMatching: boolean;
  /** お相手があなたのAIと話せるか（設計判断 190）。運営が止めている間は null で、切り替えを出さない */
  aiChatOpen: boolean | null;
}) {
  const router = useRouter();
  const [notify, setNotify] = useState(emailNotifications);
  const [isPaused, setIsPaused] = useState(paused);
  const [listed, setListed] = useState(discoverable);
  const [auto, setAuto] = useState(autoMatching);
  const [aiChat, setAiChat] = useState(aiChatOpen);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function update(body: {
    emailNotifications?: boolean;
    agentPaused?: boolean;
    discoverable?: boolean;
    autoMatching?: boolean;
    aiChatOpen?: boolean;
  }) {
    // 押した直後に表示を切り替え、保存に失敗したら元に戻す
    const previous = { notify, isPaused, listed, auto, aiChat };
    if (body.emailNotifications !== undefined) setNotify(body.emailNotifications);
    if (body.agentPaused !== undefined) setIsPaused(body.agentPaused);
    if (body.discoverable !== undefined) setListed(body.discoverable);
    if (body.autoMatching !== undefined) setAuto(body.autoMatching);
    if (body.aiChatOpen !== undefined) setAiChat(body.aiChatOpen);
    setBusy(true);
    setError(null);
    try {
      const result = await api.updateSettings(body);
      setNotify(result.emailNotifications);
      setIsPaused(result.status === "paused");
      setListed(result.discoverable);
      setAuto(result.autoMatching);
      if (aiChatOpen !== null) setAiChat(result.aiChatOpen);
      router.refresh();
    } catch (e) {
      setNotify(previous.notify);
      setIsPaused(previous.isPaused);
      setListed(previous.listed);
      setAuto(previous.auto);
      setAiChat(previous.aiChat);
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
          checked={notify}
          disabled={busy}
          onChange={(value) => update({ emailNotifications: value })}
        />
        <Toggle
          label="お相手探しをお休みする"
          checked={isPaused}
          disabled={busy || !canPause}
          onChange={(value) => update({ agentPaused: value })}
        />
        {/* お休み（新しいことを全部止める）とは別の設定。お休みの間に切り替えた分は、再開してから効く（設計判断 197） */}
        <Toggle
          label={AUTO_MATCHING_TEXT.settingLabel}
          checked={auto}
          disabled={busy || !canPause}
          onChange={(value) => update({ autoMatching: value })}
        />
        <Toggle
          label={DISCOVER_TEXT.settingLabel}
          description={DISCOVER_TEXT.settingDescription}
          checked={listed}
          disabled={busy || !canPause}
          onChange={(value) => update({ discoverable: value })}
        />
        {aiChat === null ? null : (
          <Toggle
            label={AI_CHAT_TEXT.settingLabel}
            checked={aiChat}
            disabled={busy || !canPause}
            onChange={(value) => update({ aiChatOpen: value })}
          />
        )}
      </Card>
      <p className="px-5 text-right">
        <HelpLink to="settings" label="通知とお相手探しの設定" />
      </p>
      {error ? <Alert tone="danger">{error}</Alert> : null}
    </div>
  );
}
