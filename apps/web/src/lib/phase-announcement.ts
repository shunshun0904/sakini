import {
  MEMBERSHIP_LONG_PLANS_NOTE,
  MEMBERSHIP_PRICE_INLINE,
  MINOR_PROHIBITED_NOTICE,
  PATHS,
  isOutsideServiceArea,
  outsideAreaNote,
  type PhaseAnnouncementKind,
} from "@sakini/shared";

/**
 * 段階を切り替えたときに、登録している利用者へ送るお知らせのメール。
 * fromPrelaunch は、事前登録から（AIマッチングがこれから始まる）の切り替えかどうか。
 * 居住地が提供エリアの外の人には、今夜からではなく、その地域は人が集まりしだい始めると書く
 * （β版は首都圏から。設計判断 142・144）。
 * サービスの宣伝に当たるので、件名に18歳未満は利用できないことを書く（出会い系サイト規制法 第10条）。
 */
export function phaseAnnouncementMail({
  kind,
  fromPrelaunch,
  displayName,
  siteUrl,
  prefecture = null,
  serviceArea = [],
}: {
  kind: PhaseAnnouncementKind;
  fromPrelaunch: boolean;
  displayName: string;
  siteUrl: string;
  /** 受け取る人の居住地の都道府県コード */
  prefecture?: string | null;
  /** いまの提供エリアの都道府県コード */
  serviceArea?: readonly string[];
}): { subject: string; text: string } {
  const greeting = displayName ? `${displayName}さん` : "こんにちは";
  const footer = ["", `メールの通知は設定から止められます：${siteUrl}${PATHS.settings}`];
  const startsTonight = isOutsideServiceArea(prefecture, serviceArea)
    ? `${outsideAreaNote(prefecture, serviceArea)}始まったら、メールでお知らせします。`
    : "今夜から、あなたのAIがお相手のAIと話し始めます。AIマッチングしたら、メールでお知らせします。";

  if (kind === "beta_started") {
    return {
      subject: `【Sakini】β版を公開しました（${MINOR_PROHIBITED_NOTICE}）`,
      text: [
        greeting,
        "",
        "事前登録ありがとうございます。Sakiniのβ版を公開しました。",
        startsTonight,
        "",
        "β版の期間中は、本マッチング後のメッセージを含め、すべての機能をどなたも無料でご利用いただけます。",
        "",
        `${siteUrl}${PATHS.home}`,
        ...footer,
      ].join("\n"),
    };
  }

  return {
    subject: `【Sakini】正式公開のお知らせ（${MINOR_PROHIBITED_NOTICE}）`,
    text: [
      greeting,
      "",
      fromPrelaunch
        ? "事前登録ありがとうございます。Sakiniを正式公開しました。"
        : "いつもSakiniをご利用いただき、ありがとうございます。本日、Sakiniを正式公開しました。",
      ...(fromPrelaunch ? [startsTonight] : []),
      "",
      "AIマッチングと本マッチングは、どなたも無料です。",
      `本マッチング後のメッセージは、女性は無料、男性・その他の方は有料会員（${MEMBERSHIP_PRICE_INLINE}。${MEMBERSHIP_LONG_PLANS_NOTE}）でご利用いただけます。`,
      "",
      `料金プラン：${siteUrl}${PATHS.pricing}`,
      ...footer,
    ].join("\n"),
  };
}
