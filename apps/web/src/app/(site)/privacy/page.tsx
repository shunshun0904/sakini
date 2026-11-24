import type { Metadata } from "next";
import { PATHS, TERMS_VERSION, appViewPath } from "@sakini/shared";
import Link from "next/link";
import { LegalPage } from "@/components/legal-page";
import { isAppView } from "@/lib/app-view";

export const metadata: Metadata = { title: "プライバシーポリシー" };

export default async function PrivacyPage() {
  // アプリ用の表示から移るときも、アプリ用の表示のまま（設計判断 70）
  const deletionHref = (await isAppView())
    ? appViewPath(PATHS.accountDeletion)
    : PATHS.accountDeletion;
  return (
    <LegalPage title="プライバシーポリシー" updatedAt={TERMS_VERSION}>
      <section>
        <h2>1. 取得する情報</h2>
        <ul>
          <li>メールアドレス（登録・ログインのため）</li>
          <li>居住地の都道府県、生年月日、性別、質問票の回答、プロフィール写真</li>
          <li>年齢確認のための書類の画像（審査が終わりしだい削除します）</li>
          <li>
            本人確認（顔認証）のための自撮りの画像。書類の写真と同じ方かどうかを運営が目視で確かめるために使い、審査が終わりしだい削除します
          </li>
          <li>
            AIどうしの会話ログ、AIマッチングしたお相手への回答（いいね・見送る）、利用者どうしのメッセージ
          </li>
          <li>友だち紹介の記録（招待コード、紹介した方と招待された方の対応、特典の状況）</li>
        </ul>
      </section>
      <section>
        <h2>2. 利用目的</h2>
        <ul>
          <li>利用者の代わりに会話するAI（以下「あなたのAI」）による会話と相性の判定</li>
          <li>AIマッチング・本マッチングと、利用者どうしのメッセージの提供</li>
          <li>法令に基づく年齢確認と、なりすましを防ぐための本人確認</li>
          <li>友だち紹介の特典の提供</li>
          <li>不正利用の防止、問い合わせへの対応、サービスの改善</li>
        </ul>
      </section>
      <section>
        <h2>3. LLM事業者への送信</h2>
        <p>
          あなたのAIの会話と判定を生成するため、質問票の回答から作成した情報を、LLM事業者のAPIへ送信します。送信した情報が事業者のAIの学習に使われない契約のAPIを利用します。利用する事業者は
          Anthropic, PBC（所在国：米国）で、同社の Claude の API を利用します。
        </p>
      </section>
      <section>
        <h2>4. 会話ログの扱い</h2>
        <p>
          双方のAIが相性ありと判定した場合（AIマッチング）に限り、その会話ログを両者に表示します。判定を通らなかった会話ログは相手に表示しません。
        </p>
      </section>
      <section>
        <h2>5. メッセージの扱い</h2>
        <p>
          利用者同士のメッセージは通信の秘密として扱い、運営者が内容を確認するのは、通報を受けた場合など必要な範囲に限ります。
        </p>
      </section>
      <section>
        <h2>6. 有料会員の決済</h2>
        <p>
          有料会員の支払いには、決済サービス（Stripe）を利用します。クレジットカードの情報は決済サービスが扱い、本サービスは保持しません。本サービスは、決済サービスの顧客ID、有料会員の状態と更新日を保存します。
        </p>
      </section>
      <section>
        <h2>7. 外部送信に関する公表</h2>
        <p>
          本サービスは、不具合を見つけて直すため、画面でエラーが起きたときに、その技術的な情報（エラーの内容、発生した画面のアドレス、ブラウザの種類）を、エラー監視サービス
          Sentry（所在国：米国）へ送信します。メールアドレス、Cookie、入力した内容など、利用者を特定できる情報は送らない設定にしています。解析ツールや広告事業者へは送信していません。導入する場合は、送信する情報の内容、送信先、利用目的をここで公表します。
        </p>
      </section>
      <section>
        <h2>8. 退会時の削除</h2>
        <p>
          退会すると、プロフィール、質問票の回答、あなたのAIの設定、プロフィール写真、招待コードを削除し、使っていない友だち紹介の特典を取り消します。紹介の記録は、紹介した方・招待された方の特典の管理のため保存します。年齢確認の審査記録（書類の種類、審査日時）は法令への対応のため保存します。審査の前に退会したときは、書類と自撮りの画像も削除します。
        </p>
        <p>
          退会の方法は、
          <Link href={deletionHref} className="text-brand-strong underline">
            アカウントの削除（退会）
          </Link>
          をご覧ください。
        </p>
      </section>
    </LegalPage>
  );
}
