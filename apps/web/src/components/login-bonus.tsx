"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { DISCOVER_TEXT, PATHS, type DiscoverBonusResponse } from "@sakini/shared";
import { Alert } from "@/components/ui/alert";
import { api } from "@/lib/api-client";

/**
 * ログインボーナス（設計判断 123）：ホームとさがすを開いたときに受け取る。その日に初めて開いたときだけ、
 * さがすで選べる人数が1人分たまるので、そのことを知らせる（2回目以降・上限・さがすを使えないときは何も出さない）。
 * onClaimed には、受け取った結果（残りと上限）を毎回渡す（さがすの画面の数を新しくするため）
 */
export function LoginBonus({
  linkToDiscover = false,
  onClaimed,
}: {
  linkToDiscover?: boolean;
  onClaimed?: (result: DiscoverBonusResponse) => void;
}) {
  const [granted, setGranted] = useState<DiscoverBonusResponse | null>(null);
  const claimed = useRef(onClaimed);
  useEffect(() => {
    claimed.current = onClaimed;
  }, [onClaimed]);

  useEffect(() => {
    // 開発モードでは2回呼ばれる（2回目は「受け取り済み」）。1回目の結果も捨てずに使う
    api.discover
      .claimBonus()
      .then((result) => {
        claimed.current?.(result);
        if (result.granted) setGranted(result);
      })
      .catch(() => {
        // 受け取れなかったときは、次に開いたときにまた試す
      });
  }, []);

  if (!granted) return null;
  return (
    <Alert tone="ok" title="ログインボーナス">
      {DISCOVER_TEXT.bonusGranted(granted.bonusPicks, granted.maxBonusPicks)}
      {linkToDiscover ? (
        <Link href={PATHS.discover} className="mt-2 block font-bold text-brand-strong underline">
          {DISCOVER_TEXT.openDiscover}
        </Link>
      ) : null}
    </Alert>
  );
}
