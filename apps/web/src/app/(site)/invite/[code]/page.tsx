import type { Metadata } from "next";
import Link from "next/link";
import {
  MINOR_PROHIBITED_NOTICE,
  PATHS,
  REFERRAL_BENEFITS,
  normalizeReferralCode,
  referralPhaseNote,
} from "@sakini/shared";
import { FreePeriodNotice } from "@/components/free-period-notice";
import { ChatIcon, SparkleIcon } from "@/components/icons";
import { ButtonLink } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { linkPreview } from "@/lib/link-preview";
import { getServicePhase } from "@/lib/service-phase";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const metadata: Metadata = {
  title: "友だちからの招待",
  // 紹介した人にも特典があることを書く（ステルスマーケティングにならないように）
  description: `友だちから、AIどうしが先に話す次世代マッチングアプリ「Sakini」に招待されました。このリンクから登録すると特典があります（紹介した方にも特典があります）。${MINOR_PROHIBITED_NOTICE}。`,
  ...linkPreview("invite"),
};

/**
 * 招待リンク（/invite/<コード>）。コードは proxy が Cookie に覚え、登録の同意の画面で使う。
 * 紹介した人の名前は出さない（コードが使えるかだけを確かめる）。
 */
export default async function InvitePage(props: PageProps<"/invite/[code]">) {
  const { code: raw } = await props.params;
  const code = normalizeReferralCode(decodeURIComponent(raw));
  const supabase = await createSupabaseServerClient();
  const [valid, phase] = await Promise.all([
    code
      ? supabase.rpc("referral_code_is_valid", { p_code: code }).then(({ data }) => data === true)
      : Promise.resolve(false),
    getServicePhase(),
  ]);
  const notes = {
    ai_bonus: referralPhaseNote("ai_bonus", phase),
    free_month: referralPhaseNote("free_month", phase),
  };

  if (!valid) {
    return (
      <div className="space-y-6">
        <header>
          <h1 className="text-2xl font-bold">この招待リンクは使えません</h1>
          <p className="mt-2 text-muted">
            リンクが途中で切れているか、招待した方が退会している可能性があります。招待なしでも、無料で登録できます。
          </p>
        </header>
        <ButtonLink href={PATHS.top}>Sakiniについて見る</ButtonLink>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <section className="-mx-4 -mt-6 bg-gradient-to-b from-brand-soft via-canvas to-canvas px-4 pb-2 pt-10 text-center">
        <p className="text-sm font-bold tracking-widest text-brand dark:text-brand-strong">
          友だちからの招待
        </p>
        <h1 className="mt-3 text-[1.75rem] font-extrabold leading-snug">
          Sakiniに
          <br />
          招待されました
        </h1>
        <p className="mt-3 text-muted">
          次世代マッチングアプリ。出会う前に、AIどうしが話しておく。
        </p>
      </section>

      <section aria-labelledby="benefits" className="space-y-3">
        <h2 id="benefits" className="text-xl font-bold">
          招待で登録すると
        </h2>
        <Card className="space-y-4 text-sm">
          <div className="flex items-start gap-3">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-brand-soft text-brand dark:text-brand-strong">
              <SparkleIcon width={18} height={18} />
            </span>
            <p>
              <span className="block font-bold">女性：{REFERRAL_BENEFITS.ai_bonus.title}</span>
              {REFERRAL_BENEFITS.ai_bonus.body}
              {notes.ai_bonus ? (
                <span className="mt-1 block text-muted">{notes.ai_bonus}</span>
              ) : null}
            </p>
          </div>
          <div className="flex items-start gap-3">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-brand-soft text-brand dark:text-brand-strong">
              <ChatIcon width={18} height={18} />
            </span>
            <p>
              <span className="block font-bold">
                男性・その他：{REFERRAL_BENEFITS.free_month.title}
              </span>
              {REFERRAL_BENEFITS.free_month.body}
              {notes.free_month ? (
                <span className="mt-1 block text-muted">{notes.free_month}</span>
              ) : null}
            </p>
          </div>
        </Card>
        <p className="text-xs text-muted">
          特典は、登録の手続き（年齢確認）が済むと受け取れます。招待した方にも特典があります。招待コード：
          <span className="font-bold tracking-wider">{code}</span>
        </p>
      </section>

      <FreePeriodNotice phase={phase} />

      <section className="space-y-3 text-center">
        <ButtonLink href={PATHS.login}>
          {phase === "prelaunch" ? "招待を受けて無料で事前登録する" : "招待を受けて無料で登録する"}
        </ButtonLink>
        <p className="flex justify-center gap-4 text-sm">
          <Link href={PATHS.top} className="text-brand-strong underline">
            Sakiniのしくみ
          </Link>
          <Link href={PATHS.pricing} className="text-brand-strong underline">
            料金プラン
          </Link>
        </p>
      </section>
    </div>
  );
}
