"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { ApiError } from "@sakini/api-client";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api-client";

/** 止めた紹介の特典を、運営が確かめて渡すか取り消す（設計判断 100） */
export function ReferralButtons({ inviteeId }: { inviteeId: string }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function decide(decision: "release" | "cancel") {
    setPending(true);
    setError(null);
    try {
      await api.admin.decideReferral(inviteeId, { decision });
      router.refresh();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "保存できませんでした。");
      setPending(false);
    }
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        <Button type="button" disabled={pending} onClick={() => void decide("release")}>
          特典を渡す
        </Button>
        <Button
          type="button"
          variant="secondary"
          disabled={pending}
          onClick={() => void decide("cancel")}
        >
          取り消す
        </Button>
      </div>
      {error ? <Alert tone="danger">{error}</Alert> : null}
    </div>
  );
}
