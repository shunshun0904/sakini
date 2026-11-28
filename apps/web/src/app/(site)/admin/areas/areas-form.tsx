"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { ApiError } from "@sakini/api-client";
import { isPrefectureCode } from "@sakini/shared";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { ChoiceOption } from "@/components/ui/field";
import { api } from "@/lib/api-client";

export function AreasForm({
  prefectures,
  initial,
}: {
  prefectures: { code: string; name: string }[];
  initial: string[];
}) {
  const router = useRouter();
  const [selected, setSelected] = useState<string[]>(initial);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function save() {
    setPending(true);
    setError(null);
    setMessage(null);
    try {
      const result = await api.admin.updateAreas({
        prefectures: selected.filter(isPrefectureCode),
      });
      setMessage(
        `保存しました。待機リストの ${result.notifiedWaitlistUsers} 人と、新しく入った地域で利用中の ${result.notifiedMembers} 人に通知しました。`,
      );
      router.refresh();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "保存できませんでした。");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-2">
        {prefectures.map((p) => (
          <ChoiceOption
            key={p.code}
            type="checkbox"
            name="prefectures"
            value={p.code}
            label={p.name}
            checked={selected.includes(p.code)}
            onChange={(checked) =>
              setSelected((prev) =>
                checked ? [...prev, p.code] : prev.filter((c) => c !== p.code),
              )
            }
          />
        ))}
      </div>
      {message ? <Alert tone="ok">{message}</Alert> : null}
      {error ? <Alert tone="danger">{error}</Alert> : null}
      <Button type="button" onClick={save} loading={pending} disabled={selected.length === 0}>
        提供エリアを保存する
      </Button>
    </div>
  );
}
