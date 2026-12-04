"use client";

import Link from "next/link";
import { useState } from "react";
import { ApiError } from "@sakini/api-client";
import { PATHS, RESEARCH_POLICY_ANCHOR, RESEARCH_TEXT } from "@sakini/shared";
import { Phrases } from "@/components/phrases";
import { Alert } from "@/components/ui/alert";
import { Card } from "@/components/ui/card";
import { api } from "@/lib/api-client";
import { Toggle } from "./settings-toggles";

/** 研究・分析への協力（設計判断 147。既定はオン。オフにしても、サービスの使い方は変わらない） */
export function ResearchSetting({ initial }: { initial: boolean }) {
  const [participating, setParticipating] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function update(value: boolean) {
    // 押した直後に表示を切り替え、保存に失敗したら元に戻す
    const previous = participating;
    setParticipating(value);
    setBusy(true);
    setError(null);
    try {
      const result = await api.updateSettings({ researchParticipation: value });
      setParticipating(result.researchParticipation);
    } catch (e) {
      setParticipating(previous);
      setError(e instanceof ApiError ? e.message : "保存できませんでした。");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3">
      <Card className="p-0">
        <Toggle
          label={RESEARCH_TEXT.settingLabel}
          description={RESEARCH_TEXT.settingDescription}
          checked={participating}
          disabled={busy}
          onChange={(value) => void update(value)}
        />
      </Card>
      <p className="text-sm text-muted">
        {RESEARCH_TEXT.settingNote}くわしくは、
        <Link
          href={`${PATHS.privacy}#${RESEARCH_POLICY_ANCHOR}`}
          className="text-brand-strong underline"
        >
          <Phrases text={RESEARCH_TEXT.policyLink} />
        </Link>
        をご覧ください。
      </p>
      {error ? <Alert tone="danger">{error}</Alert> : null}
    </div>
  );
}
