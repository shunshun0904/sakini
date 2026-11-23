import { PATHS } from "@sakini/shared";
import { ButtonLink } from "@/components/ui/button";
import { PageTitle } from "@/components/ui/card";

export default function NotFound() {
  return (
    <div className="space-y-6">
      <PageTitle title="ページが見つかりません" lead="URLが正しいか確かめてください。" />
      <ButtonLink href={PATHS.top} variant="secondary">
        トップへ戻る
      </ButtonLink>
    </div>
  );
}
