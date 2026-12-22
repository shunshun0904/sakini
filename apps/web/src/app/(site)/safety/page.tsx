import type { Metadata } from "next";
import { MINIMUM_AGE, PATHS, appViewPath, type AppWebPage } from "@sakini/shared";
import Link from "next/link";
import { LegalPage } from "@/components/legal-page";
import { isAppView } from "@/lib/app-view";
import { publicPageMetadata } from "@/lib/indexing";

export const metadata: Metadata = publicPageMetadata(PATHS.safety, { title: "安全への取り組み" });

/**
 * 安全への取り組み。Google Play の子どもの安全の基準（CSAE。ソーシャル・出会いのアプリに必須）として、
 * 公開の基準のページを兼ねる（アプリ名・運営者名、禁止すること、見つけたときの対応、連絡の窓口）。
 * 利用者向けの詐欺の注意と、初めて会うときの注意もここに置く。アプリからも開く（設計判断 70）
 */
export default async function SafetyPage() {
  // アプリ用の表示から移るときも、アプリ用の表示のまま（上下のメニューを出さない。設計判断 70）
  const appView = await isAppView();
  const href = (page: AppWebPage) => (appView ? appViewPath(page) : page);
  const linkClass = "text-brand-strong underline";

  return (
    <LegalPage title="安全への取り組み" updatedAt="2026-11-24">
      <p>
        Sakini（サキニ）は、利用者の皆さまが安心して出会えるよう、次のことに取り組んでいます。このページは、Sakini
        の運営者（
        <Link href={href(PATHS.about)} className={linkClass}>
          運営者情報
        </Link>
        ）が定める、子どもの安全に関する基準を兼ねています。
      </p>

      <section>
        <h2>{MINIMUM_AGE}歳未満の方は利用できません</h2>
        <ul>
          <li>
            法律（出会い系サイト規制法）に基づき、{MINIMUM_AGE}歳未満の方の利用を禁止しています。
          </li>
          <li>
            登録のときに、年齢と生年月日がわかる書類の画像と、指定のポーズで撮った自撮りを運営が目視で確かめ、
            {MINIMUM_AGE}
            歳以上であることと、ご本人であることを確認します。確認が済むまで、AIマッチング・本マッチング・メッセージは使えません。
          </li>
        </ul>
      </section>

      <section>
        <h2>子どもの性的搾取・虐待（CSAE）を認めません</h2>
        <p>
          Sakini
          は、子どもの性的搾取・虐待（CSAE）と、児童の性的虐待の画像や動画（CSAM）を一切認めません。次のことを禁止しています。
        </p>
        <ul>
          <li>{MINIMUM_AGE}歳未満の方が利用すること</li>
          <li>児童を異性交際の相手方となるよう誘うこと（法律で禁止されています）</li>
          <li>児童の性的な画像・動画を送ること、求めること、そのありかを伝えること</li>
          <li>子どもを性的に扱う内容を書くこと</li>
        </ul>
        <p>
          通報や運営の確認でこれらを見つけたときは、直ちに表示されないようにし、そのアカウントの利用を停止します。内容は法令に従って保存・削除し、警察などの関係機関へ通報します。
        </p>
      </section>

      <section>
        <h2>通報と連絡の窓口</h2>
        <ul>
          <li>
            お相手が{MINIMUM_AGE}
            歳未満かもしれない、規約に反する、怖い思いをした、と感じたら、お相手のプロフィールやメッセージの画面の「通報」から知らせてください。運営が確認し、利用の停止などを行います。
            {MINIMUM_AGE}
            歳未満の疑いの通報は最優先で確かめ、確かめ終わるまで、その方を新しいAIマッチングに出しません。通報したことは、お相手には知らせません。
          </li>
          <li>
            やり取りをやめたいときは、メッセージの画面のメニューの「本マッチングを終える」から、いつでも終えられます。お相手には「この本マッチングは終了しました」とだけ表示され、理由は伝わりません。困ったことがあったときは、通報もしてください。
          </li>
          <li>
            AIどうしの会話や自己紹介など、AI
            が作った内容に不快なものや事実と違うものがあったら、その下の「AI
            の内容を報告する」から知らせてください。運営が確認し、AI の改善に使います。
          </li>
          <li>
            子どもの安全に関するご連絡は、
            <Link href={href(PATHS.contact)} className={linkClass}>
              お問い合わせフォーム
            </Link>
            （種類：安全・トラブル）で受け付けています。
          </li>
        </ul>
      </section>

      <section>
        <h2>運営の取り組み</h2>
        <ul>
          <li>あなたのAIどうしの会話は、連絡先などが出ないよう検査しています。</li>
          <li>プロフィール写真は、運営が確かめたものだけをお相手に表示します。</li>
          <li>
            写真がご本人のものでない（なりすまし）疑いがあるときは、本人確認（書類と自撮り）のやり直しをお願いし、確かめ終わるまでAIマッチングとメッセージをお休みにします。
          </li>
          <li>規約に反するメッセージ・写真・表示名は、運営が表示されないようにします。</li>
          <li>
            メッセージにお金・投資・副業の話、マイナンバーや身分証・認証コード・パスワードを聞き出す内容、対価を伴う交際（パパ活など）の誘い、外部のサービスへの誘導が含まれるときは、受け取った方に注意を出し、運営が確かめます。
          </li>
        </ul>
      </section>

      <section>
        <h2>詐欺にご注意ください</h2>
        <ul>
          <li>
            投資・暗号資産・副業・お金の貸し借りなど、お金の話を持ちかけられたら、詐欺のおそれがあります。応じずに通報してください。
          </li>
          <li>
            早い段階で LINE
            など外部のサービスへ誘う、会う前に個人情報や写真を求める、といった相手にも注意してください。規約では、本マッチングの前に連絡先を交換しようとすることと、営業・勧誘・金銭の要求、お金や物などの対価を伴う交際や性行為を禁止しています（
            <Link href={href(PATHS.terms)} className={linkClass}>
              利用規約
            </Link>
            ）。
          </li>
          <li>
            困ったときは、警察相談専用電話（#9110）や消費者ホットライン（188）にも相談できます。
          </li>
        </ul>
      </section>

      <section>
        <h2>初めて会うときは</h2>
        <ul>
          <li>昼間の、人の多い場所で会いましょう。</li>
          <li>家族や友人に、会う相手・場所・時間を伝えておきましょう。</li>
          <li>行き帰りの手段は自分で決め、飲み物から目を離さないようにしましょう。</li>
          <li>違和感があれば、無理をせずに切り上げてください。危険を感じたときは、110番へ。</li>
        </ul>
      </section>
    </LegalPage>
  );
}
