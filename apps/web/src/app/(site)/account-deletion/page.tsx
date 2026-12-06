import type { Metadata } from "next";
import { PATHS, appViewPath, type AppWebPage } from "@sakini/shared";
import Link from "next/link";
import { LegalPage } from "@/components/legal-page";
import { isAppView } from "@/lib/app-view";
import { publicPageMetadata } from "@/lib/indexing";

export const metadata: Metadata = publicPageMetadata(PATHS.accountDeletion, {
  title: "アカウントの削除（退会）",
});

/**
 * アカウントの削除（退会）の方法と、消すデータ・残すデータ。
 * Google Play は、アプリ内の退会に加えて、アプリの外から削除を申し込める Web のページを求める（Data safety に URL を書く）。
 * Meta（Facebook ログイン）のアプリの設定の、データの削除の方法の URL にも使う（設計判断 214）。
 * 中身は退会の処理（POST /api/account/delete と purge_user_data）とプライバシーポリシーに合わせる。
 * アプリ用の表示では、ログイン後の Web へのリンクを出さない（設計判断 70）
 */
export default async function AccountDeletionPage() {
  const appView = await isAppView();
  const href = (page: AppWebPage) => (appView ? appViewPath(page) : page);
  const linkClass = "text-brand-strong underline";

  return (
    <LegalPage title="アカウントの削除（退会）" updatedAt="2026-12-06">
      <p>Sakini（サキニ）のアカウントと、関連するデータを削除する方法です。</p>

      <section>
        <h2>削除の方法</h2>
        <ul>
          <li>アプリ：「設定」の「退会」から、確認のうえ退会できます。</li>
          <li>
            Web：
            {appView ? (
              "ログインして「設定」の「退会」から、確認のうえ退会できます。"
            ) : (
              <>
                <Link href={PATHS.login} className={linkClass}>
                  ログイン
                </Link>
                して「設定」の「退会」から、確認のうえ退会できます。
              </>
            )}
          </li>
          <li>
            メールアドレスが使えなくなったなどでログインできないときは、
            <Link href={href(PATHS.contact)} className={linkClass}>
              お問い合わせフォーム
            </Link>
            （種類：登録・ログイン・退会）からお知らせください。ご本人であることを確かめたうえで、運営が削除します。
          </li>
        </ul>
      </section>

      <section>
        <h2>削除するデータ</h2>
        <ul>
          <li>
            メールアドレスとログインの情報（退会したアカウントには、ログインできなくなります）
          </li>
          <li>
            Google・LINE・X・Facebook・Apple
            でログインした方の、それらのサービスから受け取った情報（識別子、名前、プロフィール画像のアドレスなど）
          </li>
          <li>
            プロフィール（ニックネーム、性別、生年月日、お住まいの都道府県など）と質問票の回答
          </li>
          <li>あなたのAIの設定</li>
          <li>
            プロフィール写真（さがすに出す、ぼかした写しを含みます）と、年齢確認の書類・自撮りの画像
          </li>
          <li>
            年齢確認のときに作った、氏名と生年月日の符号と顔の数値（同じ方の二重登録を見つけるためのもの）
          </li>
          <li>さがすで選んだお相手と、あなたを選んだ方の記録、さがすで非表示にした・された記録</li>
          <li>知り合いを避けるために登録した、会社・団体と学校の名前の符号</li>
          <li>招待コード。使っていない友だち紹介の特典は取り消します</li>
          <li>ご意見と、本マッチングのあとのアンケートの回答</li>
        </ul>
        <p>
          有料会員の方は、退会と同時に解約します。返事を待っているAIマッチングは取り消し、本マッチングは終了します。
        </p>
      </section>

      <section>
        <h2>残すデータ</h2>
        <ul>
          <li>
            年齢確認の審査の記録（書類の種類と審査の日時。画像は消します）：法令への対応のため
          </li>
          <li>友だち紹介の記録：紹介した方・招待された方の特典の管理のため</li>
          <li>
            規約違反で利用を停止した方の、氏名と生年月日の符号と顔の数値：別のアカウントでの再登録を防ぐため（そのために必要な間）
          </li>
          <li>
            退会の理由（任意で答えたとき）と、退会の前の画面で選んだもの：あなたと結び付けずに、サービスの改善のため
          </li>
          <li>
            お相手との間のAIどうしの会話ログとメッセージ：お相手の側にも残る記録のため（保存の期間は決まりしだい、
            <Link href={href(PATHS.privacy)} className={linkClass}>
              プライバシーポリシー
            </Link>
            でお知らせします）
          </li>
        </ul>
      </section>
    </LegalPage>
  );
}
