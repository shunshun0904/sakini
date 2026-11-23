import { MEMBERSHIP_PRICE_INLINE, PATHS, type PhaseAnnouncementKind } from "@sakini/shared";

/**
 * 段階を切り替えたときに、登録している利用者へ送るお知らせのメール。
 * fromPrelaunch は、事前登録から（AIマッチングがこれから始まる）の切り替えかどうか。
 */
export function phaseAnnouncementMail({
  kind,
  fromPrelaunch,
  displayName,
  siteUrl,
}: {
  kind: PhaseAnnouncementKind;
  fromPrelaunch: boolean;
  displayName: string;
  siteUrl: string;
}): { subject: string; text: string } {
  const greeting = displayName ? `${displayName}さん` : "こんにちは";
  const footer = ["", `メールの通知は設定から止められます：${siteUrl}${PATHS.settings}`];
  const startsTonight =
    "今夜から、あなたのAIがお相手のAIと話し始めます（女性は、顔写真の確認が済んでから始まります）。AIマッチングしたら、メールでお知らせします。";

  if (kind === "beta_started") {
    return {
      subject: "【サキニ】β版を公開しました",
      text: [
        greeting,
        "",
        "事前登録ありがとうございます。サキニのβ版を公開しました。",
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
    subject: "【サキニ】正式公開のお知らせ",
    text: [
      greeting,
      "",
      fromPrelaunch
        ? "事前登録ありがとうございます。サキニを正式公開しました。"
        : "いつもサキニをご利用いただき、ありがとうございます。本日、サキニを正式公開しました。",
      ...(fromPrelaunch ? [startsTonight] : []),
      "",
      "AIマッチングと本マッチングは、どなたも無料です。",
      `本マッチング後のメッセージは、女性は無料、男性・その他の方は有料会員（${MEMBERSHIP_PRICE_INLINE}）でご利用いただけます。`,
      "",
      `料金プラン：${siteUrl}${PATHS.pricing}`,
      ...footer,
    ].join("\n"),
  };
}
