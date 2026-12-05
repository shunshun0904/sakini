"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { ApiError } from "@sakini/api-client";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api-client";

function messageOf(e: unknown, fallback: string): string {
  return e instanceof ApiError ? e.message : fallback;
}

/** 挙動テストの入り切り（始める前に、もう一度確かめる。設計判断 141） */
export function TestMatchingSwitch({ enabled }: { enabled: boolean }) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(next: boolean) {
    setPending(true);
    setError(null);
    try {
      await api.admin.updateTestMatching({ enabled: next });
      setConfirming(false);
      router.refresh();
    } catch (e) {
      setError(messageOf(e, "切り替えられませんでした。"));
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="space-y-3">
      {error ? <Alert tone="danger">{error}</Alert> : null}
      {enabled ? (
        <Button variant="secondary" loading={pending} onClick={() => void save(false)}>
          挙動テストを止める
        </Button>
      ) : confirming ? (
        <div className="space-y-3 rounded-2xl border border-brand bg-brand-soft p-4">
          <p className="text-sm">
            次の深夜1時から、架空の利用者とテスト用アカウントのあいだで AI が話し始め、Claude
            の費用がかかります。始めますか？
          </p>
          <div className="grid grid-cols-2 gap-2">
            <Button variant="secondary" onClick={() => setConfirming(false)} disabled={pending}>
              やめる
            </Button>
            <Button loading={pending} onClick={() => void save(true)}>
              始める
            </Button>
          </div>
        </div>
      ) : (
        <Button onClick={() => setConfirming(true)}>挙動テストを始める</Button>
      )}
    </div>
  );
}

/** テスト用アカウントを、登録したメールアドレスで指定する */
export function TesterForm() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setError(null);
    try {
      await api.admin.addTester({ email: email.trim() });
      setEmail("");
      router.refresh();
    } catch (e) {
      setError(messageOf(e, "指定できませんでした。"));
    } finally {
      setPending(false);
    }
  }

  return (
    <form method="post" onSubmit={(event) => void submit(event)} className="space-y-3">
      <label className="block space-y-1 text-sm">
        <span className="font-bold">テスト用アカウントのメールアドレス</span>
        <input
          type="email"
          required
          autoComplete="off"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          className="h-12 w-full rounded-xl border border-line bg-surface px-4 text-base"
        />
      </label>
      {error ? <Alert tone="danger">{error}</Alert> : null}
      <Button type="submit" variant="secondary" loading={pending}>
        テスト用アカウントにする
      </Button>
    </form>
  );
}

/** テスト用アカウントの指定を外す */
export function RemoveTesterButton({ userId, name }: { userId: string; name: string }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function remove() {
    setPending(true);
    setError(null);
    try {
      await api.admin.removeTester(userId);
      router.refresh();
    } catch (e) {
      setError(messageOf(e, "外せませんでした。"));
      setPending(false);
    }
  }

  return (
    <div className="space-y-2">
      <button
        type="button"
        onClick={() => void remove()}
        disabled={pending}
        aria-label={`${name}をテスト用アカウントから外す`}
        className="rounded-full border border-line px-4 py-2 text-sm font-bold text-ink hover:border-brand disabled:opacity-50"
      >
        外す
      </button>
      {error ? <p className="text-xs text-danger">{error}</p> : null}
    </div>
  );
}
