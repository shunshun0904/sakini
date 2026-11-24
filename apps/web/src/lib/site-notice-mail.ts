/**
 * 障害などのお知らせのメール（設計判断 69）。利用中・お休み中の全員に送るため、
 * メールの通知をオフにした人にも届く理由を書き添える。
 */
export function siteNoticeMail({
  title,
  body,
  displayName,
  siteUrl,
}: {
  title: string;
  body: string;
  displayName: string;
  siteUrl: string;
}): { subject: string; text: string } {
  const greeting = displayName ? `${displayName}さん` : "こんにちは";
  return {
    subject: `【Sakini】${title}`,
    text: [
      greeting,
      "",
      body,
      "",
      "最新の状況は、Sakini の画面の上部でお知らせします。",
      siteUrl,
      "",
      "このメールは、サービスについての大事なお知らせのため、メールの通知の設定にかかわらずお送りしています。",
      "",
      "Sakini",
    ].join("\n"),
  };
}
