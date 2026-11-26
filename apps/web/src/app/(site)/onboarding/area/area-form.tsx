"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { ApiError } from "@sakini/api-client";
import { PREFECTURES, isPrefectureCode } from "@sakini/shared";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, Select } from "@/components/ui/field";
import { api } from "@/lib/api-client";

export function AreaForm({ initial }: { initial: string | null }) {
  const router = useRouter();
  const [prefecture, setPrefecture] = useState(initial ?? "");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!isPrefectureCode(prefecture)) return;
    setPending(true);
    setError(null);
    try {
      const result = await api.setArea({ prefecture });
      router.push(result.next);
      router.refresh();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "保存できませんでした。");
      setPending(false);
    }
  }

  return (
    <form method="post" onSubmit={submit} className="space-y-6">
      <Field id="prefecture" label="都道府県" required>
        <Select
          id="prefecture"
          name="prefecture"
          value={prefecture}
          onChange={(e) => setPrefecture(e.target.value)}
          required
        >
          <option value="" disabled>
            選んでください
          </option>
          {PREFECTURES.map((p) => (
            <option key={p.code} value={p.code}>
              {p.name}
            </option>
          ))}
        </Select>
      </Field>
      {error ? <Alert tone="danger">{error}</Alert> : null}
      <Button type="submit" disabled={!prefecture} loading={pending}>
        次へ
      </Button>
    </form>
  );
}
