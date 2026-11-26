"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { ApiError } from "@sakini/api-client";
import {
  SERVICE_PHASES,
  SERVICE_PHASE_LABELS,
  phaseAnnouncementKind,
  phaseChangeWarnings,
  type ServicePhase,
} from "@sakini/shared";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api-client";

/** サービスの段階を切り替える（切り替える前に、もう一度確かめる） */
export function PhaseForm({
  current,
  reachableUsers,
}: {
  current: ServicePhase;
  /** メールの通知をオンにしている、登録済みの利用者の数 */
  reachableUsers: number;
}) {
  const router = useRouter();
  const [selected, setSelected] = useState<ServicePhase>(current);
  const [notify, setNotify] = useState(true);
  const [confirming, setConfirming] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const announces = phaseAnnouncementKind(current, selected) !== null;
  const warnings = phaseChangeWarnings(current, selected);
  const title = SERVICE_PHASE_LABELS[selected].title;

  function choose(phase: ServicePhase) {
    setSelected(phase);
    setConfirming(false);
    setMessage(null);
    setError(null);
  }

  async function save() {
    setPending(true);
    setError(null);
    setMessage(null);
    try {
      const result = await api.admin.updatePhase({ phase: selected, notify: announces && notify });
      setMessage(
        announces && notify
          ? `「${title}」に切り替えました。${result.notifiedUsers}人にメールで知らせました。`
          : `「${title}」に切り替えました。`,
      );
      setConfirming(false);
      router.refresh();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "切り替えられませんでした。");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="space-y-4">
      <fieldset className="space-y-2">
        <legend className="mb-2 font-bold">切り替える段階</legend>
        {SERVICE_PHASES.map((phase) => {
          const checked = selected === phase;
          return (
            <label
              key={phase}
              className={`flex cursor-pointer items-start gap-3 rounded-xl border px-4 py-3 transition-colors ${
                checked ? "border-brand bg-brand-soft" : "border-line bg-surface"
              }`}
            >
              <input
                type="radio"
                name="phase"
                value={phase}
                checked={checked}
                onChange={() => choose(phase)}
                className="mt-0.5 size-5 shrink-0 accent-[var(--color-brand)]"
              />
              <span>
                <span className="block font-bold">
                  {SERVICE_PHASE_LABELS[phase].title}
                  {phase === current ? (
                    <span className="ml-2 rounded-full bg-ink px-2 py-0.5 text-[11px] text-canvas">
                      いまの段階
                    </span>
                  ) : null}
                </span>
                <span className="block text-sm text-muted">
                  {SERVICE_PHASE_LABELS[phase].description}
                </span>
              </span>
            </label>
          );
        })}
      </fieldset>

      {announces ? (
        <label className="flex items-start gap-3 text-sm">
          <input
            type="checkbox"
            checked={notify}
            onChange={(e) => setNotify(e.target.checked)}
            className="mt-0.5 size-5 shrink-0 accent-[var(--color-brand)]"
          />
          <span>
            登録している利用者にメールで知らせる（{reachableUsers}
            人。メールの通知をオフにしている人には送りません）
          </span>
        </label>
      ) : null}

      {warnings.map((warning) => (
        <Alert key={warning} tone="warn">
          {warning}
        </Alert>
      ))}
      {message ? <Alert tone="ok">{message}</Alert> : null}
      {error ? <Alert tone="danger">{error}</Alert> : null}

      {confirming ? (
        <div className="space-y-3 rounded-xl border-2 border-brand p-4">
          <p className="font-bold">「{title}」に切り替えます。よろしいですか？</p>
          <div className="grid grid-cols-2 gap-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setConfirming(false)}
              disabled={pending}
            >
              やめる
            </Button>
            <Button type="button" onClick={save} loading={pending}>
              切り替える
            </Button>
          </div>
        </div>
      ) : (
        <Button type="button" onClick={() => setConfirming(true)} disabled={selected === current}>
          {selected === current ? "いまの段階です" : `「${title}」に切り替える`}
        </Button>
      )}
    </div>
  );
}
