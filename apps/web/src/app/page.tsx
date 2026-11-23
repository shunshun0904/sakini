import { MINIMUM_AGE, PATHS, formatServiceArea } from "@sakini/shared";
import { ButtonLink } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { getServiceArea } from "@/lib/service-area";

const STEPS = [
  {
    title: "質問票に答える",
    body: "価値観や会話のスタイルを答えると、あなたらしく話すAIエージェントができます。",
  },
  {
    title: "AI同士が先に話す",
    body: "毎晩、あなたのエージェントが相手候補のエージェントと会話し、相性を判定します。",
  },
  {
    title: "合う人だけが届く",
    body: "双方のエージェントが「合う」と判定した相手だけを、会話ログと一緒に提案します。",
  },
];

export default async function TopPage() {
  const area = await getServiceArea();

  return (
    <div className="space-y-10">
      <section className="pt-6 text-center">
        <p className="text-sm font-bold tracking-widest text-brand-strong">
          AIエージェント代理マッチング
        </p>
        <h1 className="mt-3 text-3xl font-bold leading-snug">
          あなたのAIが、
          <br />
          先に話しておきました
        </h1>
        <p className="mt-4 text-muted">
          サキニは、AIエージェント同士があなたの代わりに先に会話し、
          相性が合うと判定した相手だけを提案するサービスです。
        </p>
        <div className="mt-8 space-y-3">
          <ButtonLink href={PATHS.login}>無料で登録する</ButtonLink>
          <p className="text-sm text-muted">
            あなたが操作するのは、登録と提案への回答の2回だけです。
          </p>
        </div>
      </section>

      <section aria-labelledby="how" className="space-y-4">
        <h2 id="how" className="text-xl font-bold">
          しくみ
        </h2>
        <ol className="space-y-3">
          {STEPS.map((step, index) => (
            <li key={step.title}>
              <Card className="flex gap-4">
                <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-brand-soft font-bold text-brand-strong">
                  {index + 1}
                </span>
                <div>
                  <h3 className="font-bold">{step.title}</h3>
                  <p className="mt-1 text-sm text-muted">{step.body}</p>
                </div>
              </Card>
            </li>
          ))}
        </ol>
      </section>

      <section aria-labelledby="area" className="space-y-3">
        <h2 id="area" className="text-xl font-bold">
          提供エリア
        </h2>
        <Card>
          <p className="font-bold">{formatServiceArea(area)}</p>
          <p className="mt-1 text-sm text-muted">
            エリア外にお住まいの方は、待機リストで受け付けています。提供を始めたらメールでお知らせします。
          </p>
        </Card>
      </section>

      <section className="space-y-3">
        <Card className="border-brand/40 bg-brand-soft">
          <p className="font-bold text-brand-strong">
            {MINIMUM_AGE}歳未満の方はご利用いただけません。
          </p>
          <p className="mt-1 text-sm">
            登録後に、運転免許証などの書類で年齢を確認します。確認が済むまで、相手探しは始まりません。
          </p>
        </Card>
        <ButtonLink href={PATHS.login} variant="secondary">
          登録・ログイン
        </ButtonLink>
      </section>
    </div>
  );
}
