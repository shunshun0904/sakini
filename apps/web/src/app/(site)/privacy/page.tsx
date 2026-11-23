import type { Metadata } from "next";
import { TERMS_VERSION } from "@sakini/shared";
import { LegalPage } from "@/components/legal-page";

export const metadata: Metadata = { title: "プライバシーポリシー" };

export default function PrivacyPage() {
  return (
    <LegalPage title="プライバシーポリシー" updatedAt={TERMS_VERSION}>
      <section>
        <h2>1. 取得する情報</h2>
        <ul>
          <li>メールアドレス（登録・ログインのため）</li>
          <li>居住地の都道府県、生年月日、性別、質問票の回答、プロフィール写真</li>
          <li>年齢確認のための書類の画像（審査が終わりしだい削除します）</li>
          <li>AIどうしの会話ログ、お相手の紹介への回答、利用者どうしのメッセージ</li>
        </ul>
      </section>
      <section>
        <h2>2. 利用目的</h2>
        <ul>
          <li>利用者の代わりに会話するAI（以下「あなたのAI」）による会話と相性の判定</li>
          <li>マッチ提案と、利用者同士のメッセージの提供</li>
          <li>法令に基づく年齢確認</li>
          <li>不正利用の防止、問い合わせへの対応、サービスの改善</li>
        </ul>
      </section>
      <section>
        <h2>3. LLM事業者への送信</h2>
        <p>
          あなたのAIの会話と判定を生成するため、質問票の回答から作成した情報を、LLM事業者のAPIへ送信します。送信した情報が事業者のAIの学習に使われない契約のAPIを利用します。利用する事業者と所在国は、決まりしだいここに記載します。
        </p>
      </section>
      <section>
        <h2>4. 会話ログの扱い</h2>
        <p>
          双方のAIが相性ありと判定した場合に限り、その会話ログを両者に表示します。判定を通らなかった会話ログは相手に表示しません。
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
          現在、本サービスでは利用者の情報を外部の解析ツールや広告事業者へ送信していません。導入する場合は、送信する情報の内容、送信先、利用目的をここで公表します。
        </p>
      </section>
      <section>
        <h2>8. 退会時の削除</h2>
        <p>
          退会すると、プロフィール、質問票の回答、あなたのAIの設定、プロフィール写真を削除します。年齢確認の審査記録（書類の種類、審査日時）は法令への対応のため保存します。
        </p>
      </section>
    </LegalPage>
  );
}
