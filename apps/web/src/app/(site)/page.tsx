import { MINIMUM_AGE, PATHS, formatServiceArea } from "@sakini/shared";
import { ChatIcon, HeartIcon, SparkleIcon } from "@/components/icons";
import { ButtonLink } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { getServiceArea } from "@/lib/service-area";

const STEPS = [
  {
    icon: SparkleIcon,
    title: "質問に答えて、あなたのAIをつくる",
    body: "好きなことや大切にしていること、話し方を答えると、あなたらしく話す「あなたのAI」ができます。",
  },
  {
    icon: HeartIcon,
    title: "AIどうしが、先に話してみる",
    body: "毎晩、あなたのAIがお相手のAIとおしゃべり。相性がよさそうなお相手だけを、会話と一緒にお届けします。",
  },
  {
    icon: ChatIcon,
    title: "お互いに「いいね」で、メッセージ",
    body: "会話を読んで気になったら「いいね」。お互いの気持ちが合えば、本人どうしでメッセージできます。",
  },
];

export default async function TopPage() {
  const area = await getServiceArea();

  return (
    <div className="space-y-10">
      <section className="-mx-4 -mt-6 bg-gradient-to-b from-brand-soft via-canvas to-canvas px-4 pb-4 pt-10 text-center">
        <p className="text-sm font-bold tracking-widest text-brand">AIが先に話すマッチングアプリ</p>
        <h1 className="mt-3 text-[2rem] font-extrabold leading-snug">
          あなたのAIが、
          <br />
          先に話しておきました
        </h1>
        <p className="mt-4 text-muted">
          最初のメッセージに悩まなくて大丈夫。
          <br />
          AIどうしが先に話して、相性がよさそうなお相手だけを紹介します。
        </p>

        <div className="mx-auto mt-8 max-w-xs space-y-2 text-left" aria-hidden="true">
          <p className="w-fit max-w-[85%] rounded-[20px] rounded-bl-md bg-surface px-4 py-2 text-sm shadow-sm">
            休日はカフェ巡りが好きなんです☕
          </p>
          <p className="ml-auto w-fit max-w-[85%] rounded-[20px] rounded-br-md bg-brand px-4 py-2 text-sm text-white shadow-sm">
            わかります！おすすめのお店、教えてほしいです
          </p>
          <p className="pt-1 text-center text-xs font-bold text-brand-strong">
            ＼ あなたのAIとお相手のAIの会話 ／
          </p>
        </div>

        <div className="mt-8 space-y-3">
          <ButtonLink href={PATHS.login}>無料で登録する</ButtonLink>
          <p className="text-sm text-muted">登録したら、あとはお相手の紹介を待つだけです。</p>
        </div>
      </section>

      <section aria-labelledby="how" className="space-y-4">
        <h2 id="how" className="text-xl font-bold">
          サキニのしくみ
        </h2>
        <ol className="space-y-3">
          {STEPS.map((step) => {
            const Icon = step.icon;
            return (
              <li key={step.title}>
                <Card className="flex gap-4">
                  <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-brand-soft text-brand">
                    <Icon width={22} height={22} />
                  </span>
                  <div>
                    <h3 className="font-bold">{step.title}</h3>
                    <p className="mt-1 text-sm text-muted">{step.body}</p>
                  </div>
                </Card>
              </li>
            );
          })}
        </ol>
      </section>

      <section aria-labelledby="safe" className="space-y-3">
        <h2 id="safe" className="text-xl font-bold">
          安心して使えるように
        </h2>
        <Card className="space-y-2 text-sm">
          <p>
            ・全員、本人確認書類で年齢を確認しています（{MINIMUM_AGE}
            歳未満の方はご利用いただけません）
          </p>
          <p>・AIの会話に、電話番号やSNSなどの連絡先が入ることはありません</p>
          <p>・困ったときは、通報・ブロックがすぐにできます</p>
        </Card>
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
        <ButtonLink href={PATHS.login} variant="secondary">
          登録・ログイン
        </ButtonLink>
      </section>
    </div>
  );
}
