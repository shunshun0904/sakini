import Link from "next/link";
import { NO_CANDIDATES_TEXT, PATHS, type WidenAction } from "@sakini/shared";
import { Card } from "@/components/ui/card";

/** 条件に合う方と全員組み終えた人への案内（ホーム。設計判断 245） */
export function NoCandidatesCard({
  conversations,
  actions,
}: {
  conversations: number | null;
  actions: WidenAction[];
}) {
  return (
    <Card className="animate-rise space-y-3">
      <h2 className="text-balance font-bold [word-break:auto-phrase]">
        {NO_CANDIDATES_TEXT.title(conversations)}
      </h2>
      <p className="text-sm leading-6 text-muted">{NO_CANDIDATES_TEXT.body}</p>
      {actions.length > 0 ? (
        <>
          <p className="text-sm leading-6">{NO_CANDIDATES_TEXT.widen}</p>
          <ul className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
            {actions.map((action) => (
              <li key={action.step}>
                <Link
                  href={`${PATHS.profile}?step=${action.step}`}
                  className="font-bold text-brand-strong underline"
                >
                  {action.label}
                </Link>
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </Card>
  );
}
