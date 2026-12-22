"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { ApiError } from "@sakini/api-client";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, TextArea, TextInput } from "@/components/ui/field";
import { api } from "@/lib/api-client";

function messageOf(e: unknown): string {
  return e instanceof ApiError ? e.message : "保存できませんでした。";
}

/** 新しいお知らせを出す（設計判断 69）。出すと、いまのお知らせは終わる */
export function NoticeForm({
  termsDraft,
}: {
  /** 規約の改定の予定があるときの、事前のお知らせのひな形（設計判断 255） */
  termsDraft: { title: string; body: string } | null;
}) {
  const router = useRouter();
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [saving, setSaving] = useState(false);
  const [refreshing, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    setSaving(true);
    setError(null);
    try {
      await api.admin.postNotice({ title, body });
      setTitle("");
      setBody("");
      startTransition(() => router.refresh());
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-3">
      {termsDraft ? (
        <Button
          type="button"
          variant="secondary"
          onClick={() => {
            setTitle(termsDraft.title);
            setBody(termsDraft.body);
          }}
        >
          規約の改定のお知らせの文を入れる
        </Button>
      ) : null}
      <Field
        id="notice-title"
        label="見出し"
        help="60文字まで。例：つながりにくくなっています"
        required
      >
        <TextInput
          id="notice-title"
          value={title}
          maxLength={60}
          onChange={(e) => setTitle(e.target.value)}
        />
      </Field>
      <Field
        id="notice-body"
        label="本文"
        help="1000文字まで。何が起きているか、いつまで続きそうか、利用者にしてほしいことを書く"
        required
      >
        <TextArea
          id="notice-body"
          value={body}
          maxLength={1000}
          onChange={(e) => setBody(e.target.value)}
        />
      </Field>
      <Button
        type="button"
        loading={saving || refreshing}
        disabled={!title.trim() || !body.trim()}
        onClick={submit}
      >
        お知らせを出す
      </Button>
      {error ? <Alert tone="danger">{error}</Alert> : null}
    </div>
  );
}

/** いま出しているお知らせの操作：メールで知らせる（1回だけ）・終わりにする */
export function NoticeActions({
  id,
  emailed,
  recipients,
}: {
  id: string;
  /** メールで知らせた結果（まだなら null） */
  emailed: { at: string; count: number | null } | null;
  /** 送る相手の数（利用中・お休み中の全員） */
  recipients: number;
}) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState<"email" | "end" | null>(null);
  const [refreshing, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<number | null>(null);

  async function run(action: "email" | "end") {
    setPending(action);
    setError(null);
    try {
      if (action === "email") {
        const result = await api.admin.emailNotice(id);
        setSent(result.sent);
        setConfirming(false);
      } else {
        await api.admin.endNotice(id);
      }
      startTransition(() => router.refresh());
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setPending(null);
    }
  }

  const busy = pending !== null || refreshing;
  return (
    <div className="space-y-2">
      {sent !== null ? <Alert tone="ok">{sent}人にメールで知らせました。</Alert> : null}
      {emailed ? (
        <p className="text-sm text-muted">
          メールで知らせました（{emailed.count ?? "—"}人）。もう一度は送れません。
        </p>
      ) : confirming ? (
        <div className="space-y-2 rounded-2xl border border-danger/40 p-4">
          <p className="text-sm">
            利用中・お休み中の{recipients}
            人に、このお知らせをメールで送ります。メールの通知をオフにした人にも届きます。1つのお知らせにつき1回だけ送れます。
          </p>
          <Button
            type="button"
            variant="danger"
            loading={pending === "email"}
            onClick={() => run("email")}
          >
            {recipients}人に送る
          </Button>
          <Button
            type="button"
            variant="ghost"
            disabled={busy}
            onClick={() => setConfirming(false)}
          >
            やめる
          </Button>
        </div>
      ) : (
        <Button
          type="button"
          variant="secondary"
          disabled={busy}
          onClick={() => setConfirming(true)}
        >
          メールで知らせる
        </Button>
      )}
      <Button
        type="button"
        variant="ghost"
        loading={pending === "end"}
        disabled={busy}
        onClick={() => run("end")}
      >
        お知らせを終わりにする
      </Button>
      {error ? <Alert tone="danger">{error}</Alert> : null}
    </div>
  );
}
