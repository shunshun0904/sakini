"use client";

import { useEffect } from "react";
import { Button } from "@/components/ui/button";
import { PageTitle } from "@/components/ui/card";

export default function ErrorPage({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <main className="mx-auto w-full max-w-md space-y-6 px-4 pt-10">
      <PageTitle title="エラーが発生しました" lead="時間をおいて、もう一度お試しください。" />
      <Button type="button" variant="secondary" onClick={reset}>
        再読み込み
      </Button>
    </main>
  );
}
