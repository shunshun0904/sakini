import type { Metadata } from "next";
import { MINIMUM_AGE, TERMS_VERSION } from "@sakini/shared";
import { LegalPage } from "@/components/legal-page";

export const metadata: Metadata = { title: "利用規約" };

export default function TermsPage() {
  return (
    <LegalPage title="利用規約" updatedAt={TERMS_VERSION}>
      <section>
        <h2>第1条（適用）</h2>
        <p>本規約は、サキニ（以下「本サービス」）の利用に関する条件を定めるものです。</p>
      </section>
      <section>
        <h2>第2条（利用資格）</h2>
        <ul>
          <li>{MINIMUM_AGE}歳未満の方は、本サービスを利用できません。</li>
          <li>利用者は、運営者が定める方法で年齢確認を受けるものとします。</li>
          <li>提供エリア外にお住まいの方は、提供開始まで待機リストでお待ちいただきます。</li>
        </ul>
      </section>
      <section>
        <h2>第3条（AIエージェントによる代理会話）</h2>
        <ul>
          <li>
            本サービスは、利用者の質問票の回答をもとにAIエージェントを作成し、他の利用者のAIエージェントと会話させ、相性を判定します。
          </li>
          <li>
            双方のAIエージェントが相性ありと判定した場合に限り、会話ログを含むマッチ提案を両者に表示します。
          </li>
          <li>
            AIエージェントの発言は利用者本人の発言ではなく、内容の正確性を保証するものではありません。
          </li>
        </ul>
      </section>
      <section>
        <h2>第4条（禁止事項）</h2>
        <ul>
          <li>児童を異性交際の相手方となるよう誘引する行為、その他法令に違反する行為</li>
          <li>営業、勧誘、金銭の要求その他交際以外を目的とする利用</li>
          <li>他の利用者への嫌がらせ、なりすまし、虚偽の申告</li>
          <li>連絡先など個人を特定できる情報を、マッチ成立前に交換しようとする行為</li>
        </ul>
      </section>
      <section>
        <h2>第5条（利用停止・退会）</h2>
        <p>
          運営者は、禁止事項に当たる行為や通報があった場合、確認が済むまで利用を停止することがあります。利用者は設定画面からいつでも退会できます。
        </p>
      </section>
      <section>
        <h2>第6条（料金）</h2>
        <p>
          現在、本サービスは無料で提供しています。有料の機能を設ける場合は、事前にお知らせします。
        </p>
      </section>
    </LegalPage>
  );
}
