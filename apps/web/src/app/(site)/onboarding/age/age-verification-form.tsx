"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { ApiError } from "@sakini/api-client";
import {
  DOCUMENT_TYPES,
  ID_DOCUMENT_MIME_TYPES,
  ID_DOCUMENT_TEXT,
  MAX_UPLOAD_BYTES,
  MINIMUM_AGE,
  PERSON_NAME_MAX_LENGTH,
  PERSON_NAME_TEXT,
  PHOTO_MIME_TYPES,
  SELFIE_TIPS,
  STORAGE_BUCKETS,
  buildUserObjectPath,
  documentImageHelp,
  familyNameSchema,
  givenNameSchema,
  isAdult,
  selfiePoseOf,
  todayInJapan,
  type DocumentType,
  type SelfiePose,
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

/** 選んだ画像を確かめる（形式と大きさ）。問題があればメッセージを返す */
function checkImage(selected: File, mimeTypes: readonly string[], formats: string): string | null {
  if (!mimeTypes.includes(selected.type)) return `${formats} の画像を選んでください。`;
  if (selected.size > MAX_UPLOAD_BYTES) return "画像が大きすぎます（10MBまで）。";
  return null;
}

/** 氏名の欄の入力を確かめる（API と同じ決まり。設計判断 188）。問題がなければ undefined */
function nameError(schema: typeof familyNameSchema, value: string): string | undefined {
  const result = schema.safeParse(value);
  return result.success ? undefined : result.error.issues[0]?.message;
}

export function AgeVerificationForm({
  userId,
  initialBirthDate,
  pose,
}: {
  userId: string;
  initialBirthDate: string | null;
  /** 顔認証の自撮りで指定するポーズ（サーバーが選ぶ） */
  pose: SelfiePose;
}) {
  const router = useRouter();
  const [documentType, setDocumentType] = useState<DocumentType | "">("");
  const [birthDate, setBirthDate] = useState(initialBirthDate ?? "");
  const [familyName, setFamilyName] = useState("");
  const [givenName, setGivenName] = useState("");
  const [nameErrors, setNameErrors] = useState<{ familyName?: string; givenName?: string }>({});
  const [file, setFile] = useState<File | null>(null);
  const [selfie, setSelfie] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const selectedDocument = DOCUMENT_TYPES.find((d) => d.value === documentType);
  const poseInfo = selfiePoseOf(pose);

  function onFileChange(selected: File | null) {
    setError(null);
    const problem = selected
      ? checkImage(selected, ID_DOCUMENT_MIME_TYPES, "JPEG・PNG・WebP・HEIC")
      : null;
    if (problem) setError(problem);
    setFile(selected && !problem ? selected : null);
  }

  function onSelfieChange(selected: File | null) {
    setError(null);
    const problem = selected ? checkImage(selected, PHOTO_MIME_TYPES, "JPEG・PNG・WebP") : null;
    if (problem) setError(problem);
    setSelfie(selected && !problem ? selected : null);
  }

  /** 本人フォルダへアップロードし、パスを返す（失敗したら null） */
  async function upload(image: File): Promise<string | null> {
    const path = buildUserObjectPath(userId, crypto.randomUUID(), image.type);
    const { error: uploadError } = await getSupabaseBrowserClient()
      .storage.from(STORAGE_BUCKETS.idDocuments)
      .upload(path, image, { contentType: image.type, upsert: false });
    return uploadError ? null : path;
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!documentType || !file || !selfie || !birthDate) return;
    if (!isAdult(birthDate)) {
      setError(`${MINIMUM_AGE}歳未満の方はご利用いただけません。`);
      return;
    }
    const errors = {
      familyName: nameError(familyNameSchema, familyName),
      givenName: nameError(givenNameSchema, givenName),
    };
    setNameErrors(errors);
    if (errors.familyName || errors.givenName) {
      setError("お名前の欄を確かめてください。");
      return;
    }
    setPending(true);
    setError(null);

    try {
      const [path, selfiePath] = await Promise.all([upload(file), upload(selfie)]);
      if (!path || !selfiePath) {
        setError(
          "画像をアップロードできませんでした。通信環境を確かめて、もう一度お試しください。",
        );
        setPending(false);
        return;
      }

      const result = await api.submitAgeVerification({
        documentType,
        storagePath: path,
        selfiePath,
        birthDate,
        familyName: familyName.trim(),
        givenName: givenName.trim(),
      });
      router.push(result.next);
      router.refresh();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "申請できませんでした。");
      setPending(false);
    }
  }

  return (
    <form method="post" onSubmit={submit} className="space-y-6">
      {/* 撮る所と要らない所は、選んだ書類で変わる（Web とアプリで共通。設計判断 167）。
          外国のパスポートも使えることと、マイナ免許証の選び方を添える（設計判断 184） */}
      <ChoiceFieldset legend="書類の種類" help={ID_DOCUMENT_TEXT.help} required>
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

      {/* 書類のとおりの姓・名（運営が書類と照らし合わせる。審査が済んだら消し、符号だけ残す。設計判断 188） */}
      <ChoiceFieldset legend="お名前（書類のとおり）" help={PERSON_NAME_TEXT.help}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            id="familyName"
            label={PERSON_NAME_TEXT.familyLabel}
            error={nameErrors.familyName}
            required
          >
            <TextInput
              id="familyName"
              name="familyName"
              autoComplete="family-name"
              maxLength={PERSON_NAME_MAX_LENGTH}
              value={familyName}
              onChange={(e) => setFamilyName(e.target.value)}
              aria-invalid={nameErrors.familyName ? true : undefined}
              required
            />
          </Field>
          <Field
            id="givenName"
            label={PERSON_NAME_TEXT.givenLabel}
            help={PERSON_NAME_TEXT.givenHelp}
            error={nameErrors.givenName}
          >
            <TextInput
              id="givenName"
              name="givenName"
              autoComplete="given-name"
              maxLength={PERSON_NAME_MAX_LENGTH}
              value={givenName}
              onChange={(e) => setGivenName(e.target.value)}
              aria-invalid={nameErrors.givenName ? true : undefined}
            />
          </Field>
        </div>
      </ChoiceFieldset>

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
        help={documentImageHelp(documentType || null)}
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

      <Field
        id="selfie"
        label="顔認証の自撮り"
        help="書類の写真と同じ方かどうかを、運営が目視で確かめます。画像は審査が終わりしだい削除します。"
        required
      >
        <Card className="space-y-4 p-4">
          <div
            role="note"
            aria-label="自撮りのポーズ"
            className="flex items-center gap-4 rounded-2xl bg-brand-soft p-4"
          >
            <span aria-hidden="true" className="text-5xl leading-none">
              {poseInfo?.mark}
            </span>
            <p>
              <span className="block text-xs font-bold text-brand-strong">
                このポーズで撮影してください
              </span>
              <span className="block text-lg font-extrabold [word-break:auto-phrase]">
                {poseInfo?.label}
              </span>
            </p>
          </div>
          <ul className="space-y-1 text-sm text-muted">
            {SELFIE_TIPS.map((tip) => (
              <li key={tip}>・{tip}</li>
            ))}
          </ul>
          <label className="flex min-h-12 cursor-pointer items-center justify-center rounded-full border border-dashed border-brand px-4 font-bold text-brand-strong focus-within:outline focus-within:outline-2 focus-within:outline-brand">
            {selfie ? "撮り直す" : "自撮りを撮影する"}
            <input
              id="selfie"
              name="selfie"
              type="file"
              accept={PHOTO_MIME_TYPES.join(",")}
              capture="user"
              onChange={(e) => onSelfieChange(e.target.files?.[0] ?? null)}
              className="sr-only"
            />
          </label>
          <p className="text-center text-sm text-muted">
            {selfie ? `選択中：${selfie.name}` : "JPEG・PNG・WebP、10MBまで"}
          </p>
        </Card>
      </Field>

      {error ? <Alert tone="danger">{error}</Alert> : null}
      <Button
        type="submit"
        loading={pending}
        disabled={!documentType || !file || !selfie || !birthDate || !familyName.trim()}
      >
        提出する
      </Button>
    </form>
  );
}
