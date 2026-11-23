import Link from "next/link";
import { PATHS } from "@sakini/shared";
import { Logo } from "@/components/site-chrome";
import { ButtonLink } from "@/components/ui/button";
import { PageTitle } from "@/components/ui/card";

export default function NotFound() {
  return (
    <main className="mx-auto w-full max-w-md space-y-6 px-4 pt-10">
      <Link href={PATHS.top}>
        <Logo />
      </Link>
      <PageTitle title="ページが見つかりません" lead="URLが正しいか確かめてください。" />
      <ButtonLink href={PATHS.top} variant="secondary">
        トップへ戻る
      </ButtonLink>
    </main>
  );
}
