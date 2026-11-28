import { PATHS, formatServiceArea, prefectureName } from "@sakini/shared";

/**
 * 提供エリアを広げたときに、新しく入った地域で、すでに利用中・お休み中の人へ送るお知らせ（設計判断 144）。
 * 事前登録の間に全国で登録した人は、β版を首都圏から始めると、その地域を提供エリアに入れるまで待っている。
 * 待機リストの人へのお知らせ（api/admin/areas）と同じく、件名に宣伝の注意書きは付けない
 */
export function areaStartedMail({
  displayName,
  prefecture,
  serviceArea,
  siteUrl,
}: {
  displayName: string;
  prefecture: string | null;
  serviceArea: readonly string[];
  siteUrl: string;
}): { subject: string; text: string } {
  const greeting = displayName ? `${displayName}さん` : "こんにちは";
  return {
    subject: "【Sakini】お住まいの地域でAIマッチングを始めました",
    text: [
      greeting,
      "",
      `${prefectureName(prefecture) ?? "お住まいの地域"}で、SakiniのAIマッチングを始めました。`,
      "今夜から、あなたのAIがお相手のAIと話し始めます（お休み中の方は、再開すると始まります）。AIマッチングしたら、メールでお知らせします。",
      `現在の提供エリア：${formatServiceArea(serviceArea)}`,
      "",
      `${siteUrl}${PATHS.home}`,
      "",
      `メールの通知は設定から止められます：${siteUrl}${PATHS.settings}`,
    ].join("\n"),
  };
}
