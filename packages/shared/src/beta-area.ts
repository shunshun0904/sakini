import { formatServiceArea, isNationwide, prefectureName } from "./constants/prefectures";
import type { ServicePhase } from "./phase";

/**
 * β版を始める地域（設計判断 142）：首都圏の1都3県（埼玉・千葉・東京・神奈川）。事前登録は全国で受け、
 * β版はこの地域から始めて、ほかの地域は待機にし、登録した人が集まった地域から順に広げる。
 * β版を始めるときは、運営の画面「提供エリア」をこの都道府県にする（毎晩の AIマッチングとさがすは、
 * 提供エリアの中の人だけで動く）
 */
export const BETA_LAUNCH_AREA = {
  name: "首都圏",
  label: "首都圏（東京・神奈川・埼玉・千葉）",
  prefectures: ["11", "12", "13", "14"],
} as const;

/** 居住地が、β版を始める地域（首都圏の1都3県）の中か */
export function isInBetaLaunchArea(prefecture: string | null | undefined): boolean {
  return (
    prefecture != null && (BETA_LAUNCH_AREA.prefectures as readonly string[]).includes(prefecture)
  );
}

/** 事前登録の間に、β版を始める地域を伝える文言（Web とアプリで同じ） */
export const BETA_LAUNCH_AREA_TEXT = {
  start: `β版は${BETA_LAUNCH_AREA.label}から始めます。`,
  others: "ほかの地域は、登録した人が集まった地域から順に始めます。",
} as const;

/**
 * 事前登録の間のホームに出す一文。居住地が首都圏の外なら、その地域は人が集まりしだい始めると添える
 * （居住地をまだ選んでいなければ、始める地域だけ）
 */
export function betaLaunchAreaNote(prefecture: string | null | undefined): string {
  if (!prefecture || isInBetaLaunchArea(prefecture)) return BETA_LAUNCH_AREA_TEXT.start;
  const name = prefectureName(prefecture) ?? "お住まいの地域";
  return `${BETA_LAUNCH_AREA_TEXT.start}${name}では、登録した人が集まりしだい始めます。`;
}

/**
 * 登録の「お住まいの都道府県」の画面の説明。提供エリアが全国でないときは待機リストの案内、
 * 全国で事前登録の間は、β版を始める地域の案内を出す
 */
export function areaStepLead(serviceArea: readonly string[], phase: ServicePhase | null): string {
  const usage = "お住まいの都道府県は、お相手に表示し、お相手探しの条件にも使います。";
  if (!isNationwide(serviceArea)) {
    return `現在の提供エリアは${formatServiceArea(serviceArea)}です。エリア外の方は待機リストでお待ちいただき、提供を始めたらメールでお知らせします。`;
  }
  if (phase === "prelaunch") {
    return `事前登録は全国で受け付けています。${BETA_LAUNCH_AREA_TEXT.start}${BETA_LAUNCH_AREA_TEXT.others}${usage}`;
  }
  return `全国どこにお住まいでもご利用いただけます。${usage}`;
}

/** 提供エリアの表示。β版を始める地域（1都3県）と同じなら「首都圏（東京・神奈川・埼玉・千葉）」 */
export function serviceAreaLabel(serviceArea: readonly string[]): string {
  const launch: readonly string[] = BETA_LAUNCH_AREA.prefectures;
  const same =
    serviceArea.length === launch.length && launch.every((code) => serviceArea.includes(code));
  return same ? BETA_LAUNCH_AREA.label : formatServiceArea(serviceArea);
}

/**
 * 居住地が提供エリアの外か（設計判断 144）。事前登録の間に全国で登録した人は、β版を首都圏から始めると、
 * その地域を提供エリアに入れるまで、毎晩の AIマッチングとさがすの対象にならない。
 * 居住地がまだの人と、提供エリアを読めない（空の）ときは外にしない
 */
export function isOutsideServiceArea(
  prefecture: string | null | undefined,
  serviceArea: readonly string[],
): boolean {
  return Boolean(prefecture) && serviceArea.length > 0 && !serviceArea.includes(prefecture ?? "");
}

/** 提供エリアの外の人への一文（ホームとメールで同じ。設計判断 144） */
export function outsideAreaNote(
  prefecture: string | null | undefined,
  serviceArea: readonly string[],
): string {
  const name = prefectureName(prefecture) ?? "お住まいの地域";
  return `いまは${serviceAreaLabel(serviceArea)}で、AIマッチングをしています。${name}では、登録した人が集まりしだい始めます。`;
}

/** 提供エリアの外の人のホームの文言（Web とアプリで同じ。設計判断 144） */
export const OUTSIDE_AREA_TEXT = {
  headline: "お住まいの地域の準備をしています",
  title: "お住まいの地域は、まだ準備中です",
  paused:
    "再開すると、お住まいの地域でAIマッチングが始まったときから、あなたのAIがお相手と話します。",
} as const;
