"use client";

import { useState } from "react";
import { ApiError } from "@sakini/api-client";
import { BLOCK_LIST_TEXT, listedName, type BlockListItem } from "@sakini/shared";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api-client";
import { formatDate } from "@/lib/format";

/** 確かめている操作（解除と、非表示にした人のブロック。表示に戻すのは確かめない） */
type Confirming = { kind: "unblock" | "block"; userId: string } | null;

function without(items: BlockListItem[], userId: string): BlockListItem[] {
  return items.filter((item) => item.userId !== userId);
}

/**
 * ブロックした人と、さがすで非表示にした人の一覧（設計判断 182）。
 * ブロックの解除は確かめてから行う（終えた本マッチングと、期限切れになった提案は戻らない）。
 * 非表示は、すぐ表示に戻せる。知り合いと気づいたときのために、非表示にした人はブロックに替えられる
 */
export function BlockLists({
  initialBlocks,
  initialHides,
}: {
  initialBlocks: BlockListItem[];
  initialHides: BlockListItem[];
}) {
  const [blocks, setBlocks] = useState(initialBlocks);
  const [hides, setHides] = useState(initialHides);
  const [confirming, setConfirming] = useState<Confirming>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function run(
    userId: string,
    action: () => Promise<unknown>,
    after: () => void,
    done: string,
  ) {
    setPending(userId);
    setError(null);
    setNotice(null);
    try {
      await action();
      after();
      setConfirming(null);
      setNotice(done);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : BLOCK_LIST_TEXT.actionFailed);
    } finally {
      setPending(null);
    }
  }

  function unblock(item: BlockListItem) {
    void run(
      item.userId,
      () => api.unblock(item.userId),
      () => setBlocks((current) => without(current, item.userId)),
      BLOCK_LIST_TEXT.unblocked(item.displayName),
    );
  }

  function unhide(item: BlockListItem) {
    void run(
      item.userId,
      () => api.discover.unhide(item.userId),
      () => setHides((current) => without(current, item.userId)),
      BLOCK_LIST_TEXT.unhidden(item.displayName),
    );
  }

  function blockHidden(item: BlockListItem) {
    void run(
      item.userId,
      () => api.block({ blockedId: item.userId }),
      () => {
        // ブロックすると、非表示の記録は消え、ブロックの一覧だけに出る
        setHides((current) => without(current, item.userId));
        setBlocks((current) => [
          { ...item, createdAt: new Date().toISOString() },
          ...without(current, item.userId),
        ]);
      },
      BLOCK_LIST_TEXT.blockedHidden(item.displayName),
    );
  }

  const linkButton = "shrink-0 text-sm font-bold text-brand-strong underline disabled:opacity-50";

  return (
    <div className="space-y-8">
      <div aria-live="polite" className="space-y-2">
        {notice ? <Alert tone="ok">{notice}</Alert> : null}
        {error ? <Alert tone="danger">{error}</Alert> : null}
      </div>

      <section className="space-y-3" aria-labelledby="blocks-title">
        <h2 id="blocks-title" className="text-lg font-bold">
          {BLOCK_LIST_TEXT.blocksTitle}
        </h2>
        <p className="text-sm text-muted">{BLOCK_LIST_TEXT.blocksLead}</p>
        {blocks.length === 0 ? (
          <p className="glass rounded-[var(--radius-card)] p-5 text-sm text-muted">
            {BLOCK_LIST_TEXT.blocksEmpty}
          </p>
        ) : (
          <ul className="glass divide-y divide-line rounded-[var(--radius-card)]">
            {blocks.map((item) => {
              const open = confirming?.kind === "unblock" && confirming.userId === item.userId;
              return (
                <li key={item.userId} className="space-y-3 px-5 py-4">
                  <div className="flex items-center justify-between gap-3">
                    <span className="min-w-0">
                      <span className="block truncate font-bold">
                        {listedName(item.displayName)}
                      </span>
                      <span className="block text-xs text-muted">
                        {BLOCK_LIST_TEXT.blockedAt(formatDate(item.createdAt))}
                      </span>
                    </span>
                    {open ? null : (
                      <button
                        type="button"
                        className={linkButton}
                        disabled={pending !== null}
                        onClick={() => setConfirming({ kind: "unblock", userId: item.userId })}
                      >
                        {BLOCK_LIST_TEXT.unblock}
                      </button>
                    )}
                  </div>
                  {open ? (
                    <div className="space-y-3 rounded-2xl border border-line p-4">
                      <p className="text-sm">{BLOCK_LIST_TEXT.unblockConfirm(item.displayName)}</p>
                      <Button
                        type="button"
                        loading={pending === item.userId}
                        onClick={() => unblock(item)}
                      >
                        {BLOCK_LIST_TEXT.unblock}
                      </Button>
                      <Button type="button" variant="ghost" onClick={() => setConfirming(null)}>
                        {BLOCK_LIST_TEXT.cancel}
                      </Button>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="space-y-3" aria-labelledby="hides-title">
        <h2 id="hides-title" className="text-lg font-bold">
          {BLOCK_LIST_TEXT.hidesTitle}
        </h2>
        <p className="text-sm text-muted">{BLOCK_LIST_TEXT.hidesLead}</p>
        {hides.length === 0 ? (
          <p className="glass rounded-[var(--radius-card)] p-5 text-sm text-muted">
            {BLOCK_LIST_TEXT.hidesEmpty}
          </p>
        ) : (
          <ul className="glass divide-y divide-line rounded-[var(--radius-card)]">
            {hides.map((item) => {
              const open = confirming?.kind === "block" && confirming.userId === item.userId;
              return (
                <li key={item.userId} className="space-y-3 px-5 py-4">
                  <div className="flex items-center justify-between gap-3">
                    <span className="min-w-0">
                      <span className="block truncate font-bold">
                        {listedName(item.displayName)}
                      </span>
                      <span className="block text-xs text-muted">
                        {BLOCK_LIST_TEXT.hiddenAt(formatDate(item.createdAt))}
                      </span>
                    </span>
                    {open ? null : (
                      <span className="flex shrink-0 gap-4">
                        <button
                          type="button"
                          className={linkButton}
                          disabled={pending !== null}
                          onClick={() => unhide(item)}
                        >
                          {BLOCK_LIST_TEXT.unhide}
                        </button>
                        <button
                          type="button"
                          className="shrink-0 text-sm text-muted underline disabled:opacity-50"
                          disabled={pending !== null}
                          onClick={() => setConfirming({ kind: "block", userId: item.userId })}
                        >
                          {BLOCK_LIST_TEXT.blockHidden}
                        </button>
                      </span>
                    )}
                  </div>
                  {open ? (
                    <div className="space-y-3 rounded-2xl border border-line p-4">
                      <p className="text-sm">
                        {BLOCK_LIST_TEXT.blockHiddenConfirm(item.displayName)}
                      </p>
                      <Button
                        type="button"
                        variant="danger"
                        loading={pending === item.userId}
                        onClick={() => blockHidden(item)}
                      >
                        {BLOCK_LIST_TEXT.blockHidden}
                      </Button>
                      <Button type="button" variant="ghost" onClick={() => setConfirming(null)}>
                        {BLOCK_LIST_TEXT.cancel}
                      </Button>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
