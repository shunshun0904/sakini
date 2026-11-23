"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { ApiError } from "@sakini/api-client";
import {
  DOCUMENT_TYPES,
  ID_DOCUMENT_MIME_TYPES,
  MAX_UPLOAD_BYTES,
  MINIMUM_AGE,
  STORAGE_BUCKETS,
  buildUserObjectPath,
  isAdult,
  todayInJapan,
  type DocumentType,
} from "@sakini/shared";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ChoiceFieldset, ChoiceOption, Field, TextInput } from "@/components/ui/field";
import { api } from "@/lib/api-client";
import { getSupabaseBrowserClient } from "@/lib/supabase/browser";

function maxBirthDate(): string {
  const today = todayInJapan();
  const year = Number(today.slice(0, 4)) - MINIMUM_AGE;
  return `${year}${today.slice(4)}`;
}

export function AgeVerificationForm({
  userId,
  initialBirthDate,
}: {
  userId: string;
  initialBirthDate: string | null;
}) {
  const router = useRouter();
  const [documentType, setDocumentType] = useState<DocumentType | "">("");
  const [birthDate, setBirthDate] = useState(initialBirthDate ?? "");
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const selectedDocument = DOCUMENT_TYPES.find((d) => d.value === documentType);

  function onFileChange(selected: File | null) {
    setError(null);
    if (!selected) {
      setFile(null);
      return;
    }
    if (!(ID_DOCUMENT_MIME_TYPES as readonly string[]).includes(selected.type)) {
      setError("JPEG・PNG・WebP・HEIC の画像を選んでください。");
      setFile(null);
      return;
    }
    if (selected.size > MAX_UPLOAD_BYTES) {
      setError("画像が大きすぎます（10MBまで）。");
      setFile(null);
      return;
    }
    setFile(selected);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!documentType || !file || !birthDate) return;
    if (!isAdult(birthDate)) {
      setError(`${MINIMUM_AGE}歳未満の方はご利用いただけません。`);
      return;
    }
    setPending(true);
    setError(null);

    try {
      const path = buildUserObjectPath(userId, crypto.randomUUID(), file.type);
      const supabase = getSupabaseBrowserClient();
      const { error: uploadError } = await supabase.storage
        .from(STORAGE_BUCKETS.idDocuments)
        .upload(path, file, { contentType: file.type, upsert: false });
      if (uploadError) {
        setError(
          "画像をアップロードできませんでした。通信環境を確かめて、もう一度お試しください。",
        );
        setPending(false);
        return;
      }

      const result = await api.submitAgeVerification({
        documentType,
        storagePath: path,
        birthDate,
      });
      router.push(result.next);
      router.refresh();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "申請できませんでした。");
      setPending(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-6">
      <ChoiceFieldset legend="書類の種類" required>
        <div className="space-y-2">
          {DOCUMENT_TYPES.map((doc) => (
            <ChoiceOption
              key={doc.value}
              type="radio"
              name="documentType"
              value={doc.value}
              label={doc.label}
              checked={documentType === doc.value}
              onChange={() => setDocumentType(doc.value)}
            />
          ))}
        </div>
      </ChoiceFieldset>
      {selectedDocument?.note ? <Alert tone="warn">{selectedDocument.note}</Alert> : null}

      <Field
        id="birthDate"
        label="生年月日"
        help="書類に記載されている生年月日を入力してください。運営が書類と照合します。承認後は変更できません。"
        required
      >
        <TextInput
          id="birthDate"
          name="birthDate"
          type="date"
          max={maxBirthDate()}
          value={birthDate}
          onChange={(e) => setBirthDate(e.target.value)}
          required
        />
      </Field>

      <Field
        id="document"
        label="書類の画像"
        help="生年月日と書類の種類が読み取れるように撮影してください。画像は審査が終わりしだい削除します。"
        required
      >
        <Card className="space-y-2 p-4">
          <label className="flex min-h-12 cursor-pointer items-center justify-center rounded-full border border-dashed border-brand px-4 font-bold text-brand-strong focus-within:outline focus-within:outline-2 focus-within:outline-brand">
            {file ? "画像を選び直す" : "書類を撮影・選択する"}
            <input
              id="document"
              name="document"
              type="file"
              accept={ID_DOCUMENT_MIME_TYPES.join(",")}
              onChange={(e) => onFileChange(e.target.files?.[0] ?? null)}
              className="sr-only"
            />
          </label>
          <p className="text-center text-sm text-muted">
            {file ? `選択中：${file.name}` : "JPEG・PNG・WebP・HEIC、10MBまで"}
          </p>
        </Card>
      </Field>

      {error ? <Alert tone="danger">{error}</Alert> : null}
      <Button type="submit" loading={pending} disabled={!documentType || !file || !birthDate}>
        提出する
      </Button>
    </form>
  );
}
